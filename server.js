const express = require("express");
const path = require("path");
const { Pool } = require("pg");
const { Storage } = require("@google-cloud/storage");

require("dotenv").config({
  path: path.join(__dirname, "example.env"),
});

const app = express();
const API_PORT = 3001;


// ========================================
// POSTGRESQL CONNECTION
// ========================================

const pool = new Pool({
  user: process.env.DBUSER,
  host: process.env.HOST,
  database: process.env.DBNAME,
  password: process.env.PASSWORD,
  port: Number(process.env.PORT || 5432),
  connectionTimeoutMillis: 10000,
  query_timeout: 120000,
  options: "-c default_transaction_read_only=on",
});

pool.on("error", error => {
  console.error("Database connection error:", error.message);
});


// ========================================
// GOOGLE CLOUD STORAGE CONNECTION
// ========================================

// GCS credentials remain on the backend.

const storage = new Storage({
  keyFilename: path.join(__dirname, "bucket_key.json"),
});


// Generate a one-hour read link.

async function generateSignedUrl(bucketName, imagePath) {

  const [signedURL] = await storage
    .bucket(bucketName)
    .file(imagePath)
    .getSignedUrl({
      version: "v4",
      action: "read",
      expires: Date.now() + 60 * 60 * 1000,
    });

  return signedURL;

}


// ========================================
// GPS TIMESTAMP STANDARDISATION HELPER
// ========================================

function standardizeGpsTime(recvTs, gpsTime) {

  if (gpsTime == null || gpsTime === "") {
    return null;
  }

  const gpsMs = Number(gpsTime);

  if (!Number.isSafeInteger(gpsMs) || gpsMs < 0) {
    return null;
  }

  // Case 1: GPS time is already in epoch milliseconds.

  if (gpsMs >= 1000000000000) {
    return gpsMs;
  }

  // Case 2: GPS time is in milliseconds-of-day.

  const DAY_MS = 86400000;

  if (gpsMs < DAY_MS) {

    if (recvTs == null) {
      return null;
    }

    const recvMs = new Date(recvTs).getTime();

    if (!Number.isFinite(recvMs)) {
      return null;
    }

    const utcDayStart =
      Math.floor(recvMs / DAY_MS) * DAY_MS;

    const candidates = [
      utcDayStart - DAY_MS + gpsMs,
      utcDayStart + gpsMs,
      utcDayStart + DAY_MS + gpsMs
    ];

    // Choose the UTC date closest to the receive timestamp.

    return candidates.reduce((closest, current) =>
      Math.abs(current - recvMs) <
      Math.abs(closest - recvMs)
        ? current
        : closest
    );

  }

  return null;

}


// ========================================
// ATTACH GPS QUALITY METADATA
// ========================================

function attachGpsMetadata(imgPoints, gpsRows) {

  const TOLERANCE_MS = 200;


  // Standardise GPS timestamps.

  const gpsFixes = gpsRows
    .map(row => ({
      gpsFixMs: standardizeGpsTime(
        row.recv_ts,
        row.gps_time
      ),
      precision: row.precision,
      correction_age: row.correction_age,
      solution_type: row.solution_type
    }))
    .filter(row => row.gpsFixMs !== null)
    .sort((a, b) => a.gpsFixMs - b.gpsFixMs);


  // Remove duplicate GPS fix timestamps.

  const uniqueFixes = [];

  for (const fix of gpsFixes) {

    const lastFix =
      uniqueFixes[uniqueFixes.length - 1];

    if (!lastFix ||
        lastFix.gpsFixMs !== fix.gpsFixMs) {

      uniqueFixes.push(fix);

    }

  }


  // Image points are already sorted by GPS timestamp.

  let gpsIndex = 0;

  let matchedCount = 0;
  let unmatchedCount = 0;


  for (const point of imgPoints) {

    const imageTime =
      new Date(point.gps_ts).getTime();


    // Find the nearest GPS fix.

    if (Number.isFinite(imageTime)) {

      while (gpsIndex + 1 < uniqueFixes.length) {

        const currentDifference = Math.abs(
          uniqueFixes[gpsIndex].gpsFixMs - imageTime
        );

        const nextDifference = Math.abs(
          uniqueFixes[gpsIndex + 1].gpsFixMs - imageTime
        );

        if (nextDifference < currentDifference) {

          gpsIndex++;

        } else {

          break;

        }

      }

    }


    const nearestFix = uniqueFixes[gpsIndex];


    // Attach metadata only when the difference
    // is within 200 milliseconds.

    if (
      Number.isFinite(imageTime) &&
      nearestFix &&
      Math.abs(
        nearestFix.gpsFixMs - imageTime
      ) <= TOLERANCE_MS
    ) {

      point.precision =
        nearestFix.precision == null
          ? null
          : Number(nearestFix.precision);

      point.correction_age =
        nearestFix.correction_age == null
          ? null
          : Number(nearestFix.correction_age);

      point.solution_type =
        nearestFix.solution_type ?? null;

      matchedCount++;

    } else {

      point.precision = null;
      point.correction_age = null;
      point.solution_type = null;

      unmatchedCount++;

    }

  }


  return {
    points: imgPoints,
    matchedCount,
    unmatchedCount
  };

}


// ========================================
// API 1: GENERATE 10 RANDOM SIGNED URLs
// ========================================

app.get("/api/images/signed-urls", async (req, res) => {

  res.setHeader("Cache-Control", "no-store");

  try {

    const { farm_id, scan_id } = req.query;

    if (
      [farm_id, scan_id].some(
        value => typeof value !== "string" || !value.trim()
      )
    ) {
      return res.status(400).json({
        message: "farm_id and scan_id are required.",
      });
    }


    const farmId = farm_id.trim();
    const scanId = scan_id.trim();


    const farmResult = await pool.query(
      `SELECT DISTINCT cloud_storage AS business_id
       FROM public.farm
       WHERE farm_id = $1`,
      [farmId]
    );


    if (farmResult.rows.length === 0) {
      return res.status(404).json({
        message: "Farm not found.",
      });
    }


    if (farmResult.rows.length !== 1) {
      throw new Error(
        "The farm has multiple business mappings."
      );
    }


    const businessId = farmResult.rows[0].business_id;


    if (
      typeof businessId !== "string" ||
      !businessId.trim()
    ) {
      throw new Error(
        "The farm does not have a valid business_id."
      );
    }


    const bucketName = businessId.trim();


    // Randomly select up to 10 distinct image filenames.

    const imageResult = await pool.query(
      `SELECT filename
       FROM (
         SELECT DISTINCT filename
         FROM scoutai.img_raw
         WHERE farm_id = $1
           AND scan_id = $2
           AND filename IS NOT NULL
           AND BTRIM(filename) <> ''
       ) AS matching_images
       ORDER BY RANDOM()
       LIMIT 10`,
      [farmId, scanId]
    );


    if (imageResult.rows.length === 0) {
      return res.status(404).json({
        message: "No images found for this farm and scan.",
      });
    }


    const images = await Promise.all(
      imageResult.rows.map(async ({ filename }) => {

        const imagePath = `${farmId}/${scanId}/${filename}`;

        const signedURL = await generateSignedUrl(
          bucketName,
          imagePath
        );

        return {
          filename,
          imagePath,
          signedURL,
        };

      })
    );


    return res.status(200).json({
      farm_id: farmId,
      scan_id: scanId,
      bucketName,
      count: images.length,
      expiresInSeconds: 3600,
      images,
    });


  } catch (error) {

    console.error("Image URL request failed:", error.message);

    return res.status(500).json({
      message:
        "Unable to generate image URLs. Check the backend terminal.",
    });

  }

});


// ========================================
// API 2: GENERATE A SINGLE SIGNED URL
// ========================================

app.get("/api/image/signed-url", async (req, res) => {

  res.setHeader("Cache-Control", "no-store");

  try {

    const {
      bucketName,
      farmName,
      scanID,
      fileName
    } = req.query;


    const values = [
      bucketName,
      farmName,
      scanID,
      fileName
    ];


    if (
      values.some(
        value => typeof value !== "string" || !value.trim()
      )
    ) {
      return res.status(400).json({
        message:
          "bucketName, farmName, scanID and fileName are required.",
      });
    }


    const imagePath = `${farmName}/${scanID}/${fileName}`;


    const signedURL = await generateSignedUrl(
      bucketName,
      imagePath
    );


    return res.status(200).json({ signedURL });


  } catch (error) {

    console.error(
      "Signed URL generation failed:",
      error.message
    );

    return res.status(500).json({
      message:
        "Unable to generate signed URL. Check the terminal.",
    });

  }

});


// ========================================
// API 3: FETCH GPS POINTS WITH QUALITY DATA
// ========================================

app.get("/api/farms/:farmId/scan-paths", async (req, res) => {

  const { farmId } = req.params;

  try {

    console.time("GPS data processing");


    // STEP 1: Fetch all original image GPS records.

    const { rows } = await pool.query(
      `SELECT
         scan_id,
         gps_ts,
         ST_Y(img_cam_loc::geometry) AS latitude,
         ST_X(img_cam_loc::geometry) AS longitude
       FROM scoutai.img_log
       WHERE farm_id = $1
         AND img_cam_loc IS NOT NULL
         AND gps_ts IS NOT NULL
       ORDER BY scan_id, gps_ts, image_id`,
      [farmId]
    );


    // STEP 2: Group image GPS points by scan ID.

    const pointsByScan = new Map();

    for (const {
      scan_id,
      gps_ts,
      latitude,
      longitude
    } of rows) {

      if (!pointsByScan.has(scan_id)) {

        pointsByScan.set(scan_id, []);

      }

      pointsByScan.get(scan_id).push({
        gps_ts,
        latitude,
        longitude
      });

    }


    // STEP 3: Prepare the response arrays.

    const scans = [];
    const scanSummary = [];


    // STEP 4: Process each scan separately.

    for (const [scanId, points] of pointsByScan) {


      // Fetch raw GPS quality information.

      const gpsResult = await pool.query(
        `SELECT
           ts AS recv_ts,
           gps_time,
           precision,
           correction_age,
           solution_type
         FROM scoutai.gps_raw
         WHERE farm_id = $1
           AND scan_id = $2
         ORDER BY ts ASC`,
        [farmId, scanId]
      );


      // STEP 5: Attach GPS quality metadata.

      const result = attachGpsMetadata(
        points,
        gpsResult.rows
      );


      // STEP 6: Prepare scan response.

      scans.push({
        scanId,
        points: result.points
      });


      // Prepare terminal verification information.

      scanSummary.push({
        scanId,
        gpsPoints: points.length,
        rawGpsRecords: gpsResult.rows.length,
        matchedPoints: result.matchedCount,
        unmatchedPoints: result.unmatchedCount
      });

    }


    // STEP 7: Display verification results.

    console.log(`Farm: ${farmId}`);

    console.log(
      `Total GPS records fetched: ${rows.length}`
    );

    console.table(scanSummary);

    console.timeEnd("GPS data processing");


    // STEP 8: Return enriched GPS records.

    return res.json({
      farmId,
      scans
    });


  } catch (error) {

    console.timeEnd("GPS data processing");

    console.error(
      "Error fetching farm scan paths:",
      error
    );

    return res.status(500).json({
      message: "Could not load farm scan paths"
    });

  }

});


// ========================================
// API 4: SERVE HTML SCAN MAP
// ========================================

app.get("/scan-map", (req, res) => {

  res.sendFile(
    path.join(__dirname, "scan-map.html")
  );

});


// ========================================
// API 5: FETCH AVAILABLE FARMS
// ========================================

app.get("/api/farms", async (req, res) => {

  try {

    const { rows } = await pool.query(`
      SELECT DISTINCT farm_id
      FROM scoutai.img_log
      WHERE img_cam_loc IS NOT NULL
        AND gps_ts IS NOT NULL
      ORDER BY farm_id
    `);


    res.json({
      farms: rows.map(row => row.farm_id)
    });


  } catch (error) {

    console.error("Error loading farms:", error);

    res.status(500).json({
      message: "Could not load farms"
    });

  }

});


// ========================================
// START BACKEND SERVER
// ========================================

const server = app.listen(API_PORT, () => {

  console.log(
    `Image API running at http://localhost:${API_PORT}`
  );

});


server.on("error", error => {

  console.error(
    "Server startup failed:",
    error.message
  );

  process.exitCode = 1;

});