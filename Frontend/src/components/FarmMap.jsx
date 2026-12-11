import { useEffect, useMemo, useState } from "react";

import DeckGL from "@deck.gl/react";
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";

//import Map, { NavigationControl } from "react-map-gl/mapbox";
import Map from "react-map-gl/mapbox";


// Mapbox access token from frontend/.env
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

const STREET_STYLE =
  "mapbox://styles/mapbox/streets-v12";

const SATELLITE_STYLE = {
  version: 8,

  sources: {
    satellite: {
      type: "raster",

      tiles: [
        import.meta.env.VITE_SATELLITE_TILE_URL
      ],

      tileSize: 256,

      attribution:
        import.meta.env.VITE_SATELLITE_ATTRIBUTION
    }
  },

  layers: [
    {
      id: "satellite-layer",
      type: "raster",
      source: "satellite"
    }
  ]
};

// Default scan colours.
const scanColors = [
  [230, 57, 70],
  [37, 99, 235],
  [22, 163, 74],
  [147, 51, 234],
  [234, 88, 12],
  [8, 145, 178],
  [190, 24, 93]
];


// GPS quality gradient colours.
const LOW_COLOR = [22, 163, 74];
const MID_COLOR = [234, 179, 8];
const HIGH_COLOR = [220, 38, 38];
const MISSING_COLOR = [156, 163, 175];


// Convert hexadecimal colour into RGB.
function hexToRgb(hex) {

  if (
    typeof hex !== "string" ||
    !/^#[0-9a-fA-F]{6}$/.test(hex)
  ) {
    return null;
  }

  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];

}


// Format an individual GPS timestamp.
function formatTimestamp(timestamp) {

  if (timestamp == null) {
    return "Unavailable";
  }

  const date = new Date(timestamp);

  return Number.isFinite(date.getTime())
    ? date.toLocaleString("en-IN")
    : "Unavailable";

}


// ========================================
// NEW: VALIDATE GPS QUALITY VALUES
// ========================================

function getNumericValue(value) {

  if (
    value == null ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;

}


// ========================================
// NEW: INTERPOLATE BETWEEN TWO COLOURS
// ========================================

function interpolateColor(startColor, endColor, ratio) {

  return startColor.map((channel, index) =>

    Math.round(
      channel +
      (endColor[index] - channel) * ratio
    )

  );

}


// ========================================
// NEW: CALCULATE GPS GRADIENT COLOUR
// ========================================

function getGradientColor(value, min, max) {

  if (
    value == null ||
    !Number.isFinite(value) ||
    !Number.isFinite(min) ||
    !Number.isFinite(max)
  ) {
    return MISSING_COLOR;
  }


  // If every value is identical.
  if (min === max) {
    return MID_COLOR;
  }


  // Convert the value into a range between 0 and 1.
  const ratio = Math.max(
    0,
    Math.min(
      1,
      (value - min) / (max - min)
    )
  );


  // Lower half: Green to Yellow.
  if (ratio <= 0.5) {

    return interpolateColor(
      LOW_COLOR,
      MID_COLOR,
      ratio * 2
    );

  }


  // Upper half: Yellow to Red.
  return interpolateColor(
    MID_COLOR,
    HIGH_COLOR,
    (ratio - 0.5) * 2
  );

}


// ========================================
// FARM MAP COMPONENT
// ========================================

export default function FarmMap({
  scans = [],
  selectedScanIds,
  colorMode = "scan"
}) {

  // Control the GPS quality legend.
const [isLegendOpen, setIsLegendOpen] =
  useState(true);

  // Control Street and Satellite map views.
const [mapMode, setMapMode] = useState("street");



  // 1. Convert backend GPS data into Deck.gl format.
  const normalizedScans = useMemo(() => {

    return scans.map((scan, index) => {

      const rawPoints =
        scan.points ||
        scan.gps_points ||
        scan.coordinates ||
        scan.path ||
        scan.gpsPoints ||
        [];


      const points = rawPoints

        .map((point) => {

          const rawLatitude =
            point.latitude ?? point.lat;

          const rawLongitude =
            point.longitude ?? point.lng ?? point.lon;


          if (
            rawLatitude == null ||
            rawLongitude == null ||
            String(rawLatitude).trim() === "" ||
            String(rawLongitude).trim() === ""
          ) {
            return null;
          }


          const latitude = Number(rawLatitude);

          const longitude = Number(rawLongitude);


          // Ignore invalid GPS coordinates.
          if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            latitude < -90 ||
            latitude > 90 ||
            longitude < -180 ||
            longitude > 180
          ) {
            return null;
          }


          return {

            position: [longitude, latitude],

            gpsTimestamp: point.gps_ts,

            // NEW: GPS quality metadata.
            precision: getNumericValue(
              point.precision
            ),

            correction_age: getNumericValue(
              point.correction_age
            ),

            solution_type:
              point.solution_type ?? null

          };

        })

        .filter(Boolean);


      const id =
        scan.scanId ??
        scan.scan_id ??
        scan.id ??
        index;


      return {

        id,

        name:
          scan.scanName ??
          scan.scan_name ??
          scan.name ??
          `Scan ${index + 1}`,

        scanDate:
          scan.scanDate ?? "Date unavailable",

        points,

        path: points.map(
          (point) => point.position
        ),

        color:
          hexToRgb(scan.color) ??
          scanColors[index % scanColors.length]

      };

    });

  }, [scans]);



  // 2. Apply selected scan filters.
  const visibleScans = useMemo(() => {

    if (selectedScanIds == null) {
      return normalizedScans;
    }

    return normalizedScans.filter((scan) =>

      selectedScanIds.some(
        (id) => String(id) === String(scan.id)
      )

    );

  }, [normalizedScans, selectedScanIds]);



  // 3. Prepare individual GPS points.
  const gpsPoints = useMemo(() => {

    return visibleScans.flatMap((scan) =>

      scan.points.map((point, index) => ({

        position: point.position,

        scanId: scan.id,

        scanName: scan.name,

        scanDate: scan.scanDate,

        color: scan.color,

        pointNumber: index + 1,

        gpsTimestamp: point.gpsTimestamp,

        // NEW: Include GPS quality metadata.
        precision: point.precision,

        correction_age: point.correction_age,

        solution_type: point.solution_type

      }))

    );

  }, [visibleScans]);



  // ========================================
  // 4. NEW: CALCULATE GPS QUALITY RANGE
  // ========================================

  const qualityRange = useMemo(() => {

    if (colorMode === "scan") {

      return {
        min: null,
        max: null,
        validCount: 0,
        missingCount: 0
      };

    }


    let min = Infinity;
    let max = -Infinity;

    let validCount = 0;
    let missingCount = 0;


    // Calculate the range without creating
    // another large array.
    for (const point of gpsPoints) {

      const value = point[colorMode];


      if (
        value == null ||
        !Number.isFinite(value)
      ) {

        missingCount++;

        continue;

      }


      if (value < min) {
        min = value;
      }


      if (value > max) {
        max = value;
      }


      validCount++;

    }


    return {

      min: validCount > 0 ? min : null,

      max: validCount > 0 ? max : null,

      validCount,

      missingCount

    };

  }, [gpsPoints, colorMode]);



  // 5. Calculate the map centre.
  const allCoordinates = useMemo(

    () => normalizedScans.flatMap(
      (scan) => scan.path
    ),

    [normalizedScans]

  );


  const [viewState, setViewState] = useState({

    longitude: 0,

    latitude: 0,

    zoom: 2,

    pitch: 0,

    bearing: 0

  });


  useEffect(() => {

    if (allCoordinates.length === 0) return;


    const longitude =

      allCoordinates.reduce(
        (sum, point) => sum + point[0], 0
      ) / allCoordinates.length;


    const latitude =

      allCoordinates.reduce(
        (sum, point) => sum + point[1], 0
      ) / allCoordinates.length;


    setViewState((previous) => ({

      ...previous,

      longitude,

      latitude,

      zoom: 14

    }));

  }, [allCoordinates]);



  // ========================================
  // 6. CREATE DECK.GL VISUALISATION LAYERS
  // ========================================

  const layers = useMemo(() => [

    // Draw connected GPS routes.
    new PathLayer({

      id: "scan-paths",

      data: visibleScans.filter(
        (scan) => scan.path.length >= 2
      ),

      getPath: (scan) => scan.path,

      getColor: (scan) => scan.color,

      getWidth: 1,

      widthMinPixels: 1,

      widthMaxPixels: 3,

      // Hide scan routes in GPS quality modes.
      visible: colorMode === "scan",

      pickable: true

    }),



    // Display individual GPS points.
    new ScatterplotLayer({

      id: "gps-points",

      data: gpsPoints,

      getPosition: (point) => point.position,


      // NEW: Apply the selected colouring mode.
      getFillColor: (point) => {

        // Existing scan-wise colours.
        if (colorMode === "scan") {

          return point.color;

        }


        // Precision or Correction Age gradient.
        return getGradientColor(

          point[colorMode],

          qualityRange.min,

          qualityRange.max

        );

      },


      // Recalculate colours when the mode
      // or numeric range changes.
      updateTriggers: {

        getFillColor: [

          colorMode,

          qualityRange.min,

          qualityRange.max

        ]

      },


      getRadius: 1,

      radiusMinPixels: 1,

      radiusMaxPixels: 3,

      filled: true,

      stroked: false,

      opacity: 0.8,

      pickable: true

    })

  ], [
    visibleScans,
    gpsPoints,
    colorMode,
    qualityRange
  ]);



  // 7. Render the map.
  return (

    <div className="farm-map-container">

      <DeckGL

        viewState={viewState}

        onViewStateChange={({ viewState }) =>
          setViewState(viewState)
        }

        controller={true}

        layers={layers}


        getTooltip={({ object }) => {

          if (!object) return null;


          const isGpsPoint =
            object.position != null;
          const scanDetails = [

          ];


          if (isGpsPoint) {

            scanDetails.push(


              `GPS Time: ${
                formatTimestamp(object.gpsTimestamp)
              }`,

        

              // NEW: GPS quality tooltip values.
              `Precision: ${
                object.precision != null
                  ? object.precision.toFixed(6)
                  : "Unavailable"
              }`,

              `Correction Age: ${
                object.correction_age ?? "Unavailable"
              }`,

              `Solution Type: ${
                object.solution_type ?? "Unavailable"
              }`

            );

          } else {

            scanDetails.push(

              "Type: Scan route",

              `GPS Points: ${
                object.path?.length ?? 0
              }`

            );

          }


          return {

            text: scanDetails.join("\n"),

            style: {

              backgroundColor: "#ffffff",

              color: "#1f2937",

              fontSize: "13px",

              padding: "12px",

              borderRadius: "6px",

              boxShadow:
                "0 2px 8px rgba(0,0,0,0.2)"

            }

          };

        }}

      >


        {/* React Map GL background map */}

        <Map

          mapboxAccessToken={MAPBOX_TOKEN}

         
         mapStyle={
  mapMode === "street"
    ? STREET_STYLE
    : SATELLITE_STYLE
}

          style={{
            width: "100%",
            height: "100%"
          }}

        >

        

        </Map>


      </DeckGL>

{/* Street / Satellite map switch */}

<div className="map-style-switch">

  <button
    type="button"
    className={mapMode === "street" ? "active" : ""}
    aria-pressed={mapMode === "street"}
    onClick={() => setMapMode("street")}
  >
    Street
  </button>

  <button
    type="button"
    className={mapMode === "satellite" ? "active" : ""}
    aria-pressed={mapMode === "satellite"}
    disabled={!import.meta.env.VITE_SATELLITE_TILE_URL}
    onClick={() => setMapMode("satellite")}
  >
    Satellite
  </button>

</div>


{/* Custom map navigation controls */}

<div className="custom-map-controls">

  <button
    type="button"
    title="Zoom In"
    aria-label="Zoom In"
    onClick={() =>
      setViewState(previous => ({
        ...previous,
        zoom: Math.min(previous.zoom + 1, 22)
      }))
    }
  >
    +
  </button>

  <button
    type="button"
    title="Zoom Out"
    aria-label="Zoom Out"
    onClick={() =>
      setViewState(previous => ({
        ...previous,
        zoom: Math.max(previous.zoom - 1, 0)
      }))
    }
  >
    −
  </button>

  <button
  type="button"
  title="Reset Map View"
  aria-label="Reset Map View"
  onClick={() => {

    if (allCoordinates.length === 0) return;

    const longitude =
      allCoordinates.reduce(
        (sum, point) => sum + point[0], 0
      ) / allCoordinates.length;

    const latitude =
      allCoordinates.reduce(
        (sum, point) => sum + point[1], 0
      ) / allCoordinates.length;

    setViewState(previous => ({
      ...previous,
      longitude,
      latitude,
      zoom: 14,
      bearing: 0,
      pitch: 0
    }));

  }}
>
  <svg
  width="18"
  height="18"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  strokeWidth="2"
  strokeLinecap="round"
  strokeLinejoin="round"
>
  <circle cx="12" cy="12" r="7" />
  <circle cx="12" cy="12" r="2" />
  <path d="M12 2v3 M12 19v3 M2 12h3 M19 12h3" />
</svg>
</button>

</div>


      {/* ================================== */}
      {/* NEW: GPS QUALITY GRADIENT LEGEND   */}
      {/* ================================== */}

      {colorMode !== "scan" &&
        gpsPoints.length > 0 && (

          <div className="gps-quality-legend">
            <button
              type="button"
              className="gps-legend-toggle"
              aria-expanded={isLegendOpen}
              aria-controls="gps-legend-content"
              onClick={() => setIsLegendOpen(previous => !previous)}
            >
              <span>{colorMode === "precision" ? "Precision" : "Correction Age"}</span>
              <svg width="16" height="16" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {isLegendOpen ? (
  <path d="m6 9 6 6 6-6" />
) : (
  <path d="m6 15 6-6 6 6" />
)}
              </svg>
            </button>
            <div id="gps-legend-content" hidden={!isLegendOpen}>
              {qualityRange.validCount > 0 ? (

                <>

                  <div
                    className="gps-gradient-bar"
                    style={{
                      background:
                        qualityRange.min === qualityRange.max
                          ? "#eab308"
                          : "linear-gradient(to right, #16a34a, #eab308, #dc2626)"
                    }}
                  />


                  <div className="gps-gradient-values">

                    <span>

                      {colorMode === "precision"
                        ? qualityRange.min.toFixed(4)
                        : qualityRange.min}

                    </span>


                    <span>

                      {colorMode === "precision"
                        ? qualityRange.max.toFixed(4)
                        : qualityRange.max}

                    </span>

                  </div>


                  <div className="gps-gradient-labels">

                    <span>Low value</span>

                    <span>High value</span>

                  </div>

                </>

              ) : (

                <p>No quality data available.</p>

              )}


              <div className="gps-legend-missing">

                <span className="gps-missing-dot" />

                <span>Missing metadata</span>

              </div>


              <div className="gps-quality-counts">

                <small>
                  Valid: {qualityRange.validCount.toLocaleString()}
                </small>

                <small>
                  Missing: {qualityRange.missingCount.toLocaleString()}
                </small>

              </div>
            </div>

          </div>

        )}



      {/* Show message when GPS data is unavailable. */}

      {allCoordinates.length === 0 && (

        <div className="map-notice">

          No valid GPS data available.

        </div>

      )}



      {/* Show message when all scans are unchecked. */}

      {allCoordinates.length > 0 &&
        visibleScans.length === 0 && (

          <div className="map-notice">

            No scans selected.
            Select a scan from the left sidebar.

          </div>

        )}


    </div>

  );

}