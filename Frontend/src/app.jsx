
import { useEffect, useState } from "react";
import FarmMap from "./components/FarmMap";
import "./App.css";


// Find the earliest GPS timestamp.
function getScanTimestamp(scan) {

  let earliestTimestamp = Infinity;

  for (const point of scan.points || []) {

    if (point.gps_ts == null) continue;

    const timestamp = new Date(point.gps_ts).getTime();

    if (
      Number.isFinite(timestamp) &&
      timestamp < earliestTimestamp
    ) {
      earliestTimestamp = timestamp;
    }

  }

  return earliestTimestamp;
}


// Scan colours.
const scanColors = [
  "#e63946",
  "#2563eb",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#0891b2",
  "#be185d"
];


function App() {

  const [farms, setFarms] = useState([]);
  const [selectedFarm, setSelectedFarm] = useState("");
  const [loadedFarm, setLoadedFarm] = useState("");

  const [scans, setScans] = useState([]);
  const [selectedScanIds, setSelectedScanIds] = useState([]);

  // Control the Available Scans menu.
  const [isScanSectionOpen, setIsScanSectionOpen] =
    useState(false);
    // Control the GPS Quality menu.
const [isGpsQualityOpen, setIsGpsQualityOpen] =
  useState(false);

// Control the sidebar width.
const [sidebarWidth, setSidebarWidth] = useState(280);

// Control the GPS point colouring mode.
const [colorMode, setColorMode] =
  useState("scan");

  const [loading, setLoading] = useState(true);
  const [loadingScans, setLoadingScans] = useState(false);

  const [error, setError] = useState("");
  const [scanError, setScanError] = useState("");


  // 1. Fetch all available farms.
  useEffect(() => {

    fetch("/api/farms")

      .then((response) => {

        if (!response.ok) {
          throw new Error("Failed to fetch farms");
        }

        return response.json();

      })

      .then((data) => {

        setFarms(data.farms || []);
        setLoading(false);

      })

      .catch((err) => {

        console.error(err);
        setError(err.message);
        setLoading(false);

      });

  }, []);


  // 2. Fetch scans after clicking Fetch Scans.
  async function fetchScans() {

    if (!selectedFarm || loadingScans) return;

    setLoadingScans(true);
    setScanError("");
    setScans([]);
    setSelectedScanIds([]);
    setLoadedFarm("");

    try {

      const response = await fetch(
        `/api/farms/${encodeURIComponent(selectedFarm)}/scan-paths`
      );

      if (!response.ok) {
        throw new Error("Failed to fetch scans");
      }

      const data = await response.json();

      const receivedScans = data.scans || [];


      // Prepare timestamps.
      const preparedScans = receivedScans.map((scan) => ({
        ...scan,
        firstTimestamp: getScanTimestamp(scan)
      }));


      // Sort scans from oldest to newest.
      preparedScans.sort((a, b) => {

        if (a.firstTimestamp === b.firstTimestamp) {
          return String(a.scanId).localeCompare(
            String(b.scanId)
          );
        }

        return a.firstTimestamp < b.firstTimestamp
          ? -1
          : 1;

      });


      // Assign names, dates and colours.
      const sortedScans = preparedScans.map((scan, index) => ({

        ...scan,

        scanName: `Scan ${index + 1}`,

        scanDate: Number.isFinite(scan.firstTimestamp)
          ? new Date(scan.firstTimestamp)
              .toLocaleDateString("en-IN")
          : "Date unavailable",

        color: scanColors[index % scanColors.length]

      }));


      setScans(sortedScans);
      setLoadedFarm(selectedFarm);


      // Select all scans by default.
      setSelectedScanIds(
        sortedScans.map((scan) => scan.scanId)
      );


      // Automatically open Available Scans.
      setIsScanSectionOpen(true);


    } catch (err) {

      console.error(err);
      setScanError(err.message);

    } finally {

      setLoadingScans(false);

    }

  }


  // 3. Select or deselect individual scans.
  function toggleScan(scanId) {

    setSelectedScanIds((current) =>

      current.includes(scanId)

        ? current.filter((id) => id !== scanId)

        : [...current, scanId]

    );

  }


  // 4. Select all scans.
  function selectAllScans() {

    setSelectedScanIds(
      scans.map((scan) => scan.scanId)
    );

  }


  // 5. Unselect all scans.
  function unselectAllScans() {

    setSelectedScanIds([]);

  }

// Resize the sidebar using the mouse.
function startSidebarResize(event) {
  if (event.button !== 0) return;

  event.preventDefault();

  event.currentTarget.setPointerCapture(
    event.pointerId
  );
}

function resizeSidebar(event) {
  if (
    !event.currentTarget.hasPointerCapture(
      event.pointerId
    )
  ) return;

  const container = event.currentTarget.parentElement;

  const newWidth =
    event.clientX -
    container.getBoundingClientRect().left;

  setSidebarWidth(
    Math.max(200, Math.min(350, newWidth))
  );
}

function stopSidebarResize(event) {
  if (
    event.currentTarget.hasPointerCapture(
      event.pointerId
    )
  ) {
    event.currentTarget.releasePointerCapture(
      event.pointerId
    );
  }
}
  return (

    <div className="app-container">


      {/* TOP HEADER */}

      <header className="app-header">

        <h1>Farm Scan Map</h1>

        <div className="farm-selector">

          <label htmlFor="farm">
            Select Farm:
          </label>

          <select
            id="farm"
            value={selectedFarm}
            disabled={loading || loadingScans}
            onChange={(event) =>
              setSelectedFarm(event.target.value)
            }
          >

            <option value="">
              -- Select Farm --
            </option>

            {farms.map((farm) => (

              <option key={farm} value={farm}>
                {farm}
              </option>

            ))}

          </select>


          <button
            className="fetch-button"
            onClick={fetchScans}
            disabled={
              !selectedFarm || loadingScans || loading
            }
          >

            {loadingScans ? "Loading..." : "Fetch Scans"}

          </button>

        </div>

        {loading && <p>Loading farms...</p>}

        {error && (
          <p className="error">Error: {error}</p>
        )}

      </header>


      {/* MAIN CONTENT */}

      <div className="main-content">


        {/* LEFT NAVIGATION SIDEBAR */}

       <aside
  className="scan-sidebar"
  style={{
    width: sidebarWidth,
    flex: `0 0 ${sidebarWidth}px`
  }}
>


          <div className="sidebar-menu-title">
            MENU
          </div>

          <ul className="sidebar-menu">


            {/* MENU ITEM 1: AVAILABLE SCANS */}

            <li className="sidebar-menu-item">

              <div className="scan-menu-heading">
              <button
                type="button"
                className={`sidebar-menu-button ${
                  isScanSectionOpen ? "active" : ""
                }`}
                aria-expanded={isScanSectionOpen}
                aria-controls="available-scans-panel"
                onClick={() =>
                  setIsScanSectionOpen(
                    (previous) => !previous
                  )
                }
              >

                {/* Layers icon */}

                <svg
                  className="sidebar-menu-icon"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 2 2 7l10 5 10-5-10-5Z" />
                  <path d="m2 12 10 5 10-5" />
                  <path d="m2 17 10 5 10-5" />
                </svg>


                <span className="sidebar-menu-label">
                  Available Scans
                </span>


                <span className="sidebar-menu-arrow">
                  {isScanSectionOpen ? "▾" : "›"}
                </span>
              </button>

                {scans.length > 0 && (
                  <div className="scan-selection-header">
                    <button
                      type="button"
                      className="select-all-icon"
                      title={selectedScanIds.length === scans.length ? "Unselect All" : "Select All"}
                      aria-label={selectedScanIds.length === scans.length ? "Unselect All" : "Select All"}
                      onClick={() => {
                        if (selectedScanIds.length === scans.length) {
                          unselectAllScans();
                        } else {
                          selectAllScans();
                        }
                      }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24"
                        fill="none" stroke="currentColor" strokeWidth="2"
                        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M11 6h10 M11 12h10 M11 18h10" />
                        {selectedScanIds.length === scans.length ? (
                          <path d="m3 4 4 4 M7 4 3 8 M3 10l4 4 M7 10l-4 4 M3 16l4 4 M7 16l-4 4" />
                        ) : (
                          <path d="m3 6 2 2 4-4 M3 12l2 2 4-4 M3 18l2 2 4-4" />
                        )}
                      </svg>
                    </button>
                  </div>
                )}
              </div>

              {/* AVAILABLE SCANS CONTENT */}

              {isScanSectionOpen && (

                <div
                  id="available-scans-panel"
                  className="sidebar-menu-content"
                >

                  {loadingScans && (
                    <p>Loading scans...</p>
                  )}


                  {!loadedFarm &&
                    !loadingScans &&
                    !scanError && (

                      <p>
                        Select a farm and click Fetch Scans.
                      </p>

                  )}


                  {loadedFarm && scans.length === 0 && (
                    <p>No scans found for this farm.</p>
                  )}


                  {scans.length > 0 && (

                    <>

                      





                      {/* Individual scan list */}

                      <div className="scan-list">

                        {scans.map((scan) => (

                          <label
                            className="scan-item"
                            key={scan.scanId}
                          >

                            <input
                              type="checkbox"
                              checked={
                                selectedScanIds.includes(
                                  scan.scanId
                                )
                              }
                              onChange={() =>
                                toggleScan(scan.scanId)
                              }
                            />


                            <span
                              className="scan-color"
                              style={{
                                backgroundColor: scan.color
                              }}
                            />


                            <span className="scan-details">

                              <small>
                                Scan ID: {scan.scanId}
                              </small>

                              <small>
                                GPS Points:{" "}
                                {scan.points?.length || 0}
                              </small>

                            </span>

                          </label>

                        ))}

                      </div>

                    </>

                  )}

                </div>

              )}

            </li>


            {/* MENU ITEM 2: GPS QUALITY */}

<li className="sidebar-menu-item">

  <button
    type="button"
    className={`sidebar-menu-button ${
      isGpsQualityOpen ? "active" : ""
    }`}
    aria-expanded={isGpsQualityOpen}
    aria-controls="gps-quality-panel"
    onClick={() =>
      setIsGpsQualityOpen(
        (previous) => !previous
      )
    }
  >

    {/* GPS Quality icon */}

    <svg
      className="sidebar-menu-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12h4l3-8 4 16 3-8h4" />
    </svg>


    <span className="sidebar-menu-label">
      GPS Quality
    </span>


    <span className="sidebar-menu-arrow">
      {isGpsQualityOpen ? "▾" : "›"}
    </span>

  </button>


  {/* GPS QUALITY CONTENT */}

  {isGpsQualityOpen && (

    <div
      id="gps-quality-panel"
      className="sidebar-menu-content"
    >

      <div className="gps-quality-options">

        {/* OPTION 1: SCAN COLOUR */}

        <label className="gps-quality-option">

          <input
            type="radio"
            name="gpsColorMode"
            value="scan"
            checked={colorMode === "scan"}
            onChange={() => setColorMode("scan")}
          />

          <span>Scan Colour</span>

        </label>


        {/* OPTION 2: PRECISION */}

        <label className="gps-quality-option">

          <input
            type="radio"
            name="gpsColorMode"
            value="precision"
            checked={colorMode === "precision"}
            onChange={() => setColorMode("precision")}
          />

          <span>Precision</span>

        </label>


        {/* OPTION 3: CORRECTION AGE */}

        <label className="gps-quality-option">

          <input
            type="radio"
            name="gpsColorMode"
            value="correction_age"
            checked={colorMode === "correction_age"}
            onChange={() =>
              setColorMode("correction_age")
            }
          />

          <span>Correction Age</span>

        </label>

      </div>

    </div>

  )}

</li>


          </ul>

        </aside>

{/* Draggable sidebar divider */}

<div
  className="sidebar-resizer"
  role="separator"
  aria-label="Resize sidebar"
  aria-orientation="vertical"
  onPointerDown={startSidebarResize}
  onPointerMove={resizeSidebar}
  onPointerUp={stopSidebarResize}
  onPointerCancel={stopSidebarResize}
>
  <span className="resize-grip">⋮</span>
</div>

        {/* RIGHT MAP SECTION */}

        <main className="map-section">

          <div className="map-header">

            <h3>GPS Scan Map</h3>

            
          </div>


          {scanError && (

            <p className="error">
              Error loading scans: {scanError}
            </p>

          )}


          {loadingScans ? (

            <div className="map-placeholder">
              Loading farm scan data...
            </div>

          ) : scans.length > 0 ? (

            <FarmMap
  key={loadedFarm}
  scans={scans}
  selectedScanIds={selectedScanIds}
  colorMode={colorMode}
/>

          ) : (

            <div className="map-placeholder">

              {scanError
                ? "Unable to load the map data."
                : loadedFarm
                  ? "No scan data available."
                  : "Select a farm and click Fetch Scans to load the map"}

            </div>

          )}

        </main>

      </div>

    </div>

  );

}

export default App;


