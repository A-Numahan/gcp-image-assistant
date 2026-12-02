# GCP Image Assistant for WebODM

GCP Image Assistant is a WebODM plugin that ranks drone images likely to contain a Ground Control Point (GCP), records image-pixel observations, and exports an ODM-compatible `gcp_list.txt` without modifying WebODM core.

The plugin is designed for straightforward installation and keeps selected drone images inside the browser. Images are not uploaded to the plugin server.

## Screenshots and demos

### Add the plugin in WebODM

<p align="center">
  <img src="docs/images/add-plugin.png" alt="Add GCP Image Assistant in WebODM">
</p>

### Basic commands

<p align="center">
  <img src="docs/images/basic-command.png" alt="GCP Image Assistant basic commands">
</p>

### GCP input format

<p align="center">
  <img src="docs/images/gcp-format.png" alt="Supported GCP coordinate format">
</p>

### Tool description

<p align="center">
  <img src="docs/images/tool-description.png" alt="GCP Image Assistant tool description">
</p>

Demo videos are stored with Git Large File Storage (Git LFS):

- [Open and stop the WebODM Docker containers](docs/videos/open-and-stop-docker.mp4)
- [Complete GCP processing workflow](docs/videos/processing.mp4)

## Features

- Imports GCP coordinates as XYZ or latitude/longitude from TXT, CSV, and TSV files.
- Reprojects loaded control points automatically when the CRS is changed.
- Converts WGS84 UTM coordinates (`EPSG:326xx` and `EPSG:327xx`) to latitude/longitude directly in the browser for candidate ranking.
- Accepts files with headers such as `name,longitude,latitude,z`.
- Accepts whitespace-delimited rows in `x y z name` or `name x y z` form.
- Reopens an existing ODM `gcp_list.txt` to review or add observations.
- Reads GPS, altitude, focal length, and image dimensions from EXIF metadata.
- Reads common DJI XMP values including `RelativeAltitude`, `GimbalYawDegree`, `GimbalPitchDegree`, and `GimbalRollDegree`.
- Ranks images by camera-to-GCP distance and, when available, camera orientation and field of view.
- Shows a yellow initial estimate calculated from the surveyed GCP and camera GPS/orientation.
- After the first confirmed observation, shows a blue epipolar guide and search window in subsequent images.
- After at least two confirmed observations, triangulates a 3D position from the observation rays and reprojects it into the remaining images.
- Automatically zooms toward an assisted prediction when an unmarked candidate image is opened.
- Requires the user to confirm every exact GCP location. Estimated positions are never saved automatically.
- Provides a minimap of all GCP and checkpoint (CHK) locations.
- Allows individual points or all points to be classified as GCP or CHK.
- Supports cursor-centered mouse-wheel zoom from 1× to 128×. Hold Shift for fine zoom.
- Supports click-and-drag panning and short-click point marking.
- Displays observation counts per control point.
- Exports the standard ODM layout:

  ```text
  EPSG:4326
  geo_x geo_y geo_z pixel_x pixel_y image_name gcp_name
  ```

> Checkpoint note: the plugin adds a `CHK-` prefix to checkpoint names in the exported file. Standard ODM still processes these rows as GCP observations; the prefix is a label and does not automatically exclude them from adjustment.

## Verified compatibility

The plugin was developed and tested against:

- WebODM `3.3.1`
- WebODM commit `9ff69d3640e1492247d3d56c5785166f1b8bd952`
- Public plugin APIs only: `PluginBase`, `Menu`, `MountPoint`, Django templates, and public assets
- The `pyproj==3.6.1` dependency already provided by WebODM

References:

- [WebODM Plugin Development Guide](https://docs.webodm.org/plugin-development-guide/)
- [WebODM source](https://github.com/OpenDroneMap/WebODM)
- [ODM GCP option and format](https://github.com/OpenDroneMap/ODM/blob/master/opendm/config.py)

The manifest specifies `webodmMinVersion` `2.9.4`, which uses the same core plugin API. Test older WebODM versions with backup data before production use.

## Install from ZIP

1. Sign in to WebODM as an administrator.
2. Open **Administration → Plugins**.
3. If a plugin named `gcp-image-assistant-stable` already exists, remove it first.
4. Download [`gcp-image-assistant-stable-0.1.19.zip`](dist/gcp-image-assistant-stable-0.1.19.zip), click **Load Plugin (.zip)**, and select the downloaded file.
5. Enable **GCP Image Assistant**.
6. Restart the WebODM `webapp` container so all Gunicorn processes reload the plugin:

   ```powershell
   docker restart webapp
   ```

7. Wait for WebODM to start, sign in again if necessary, and perform a hard refresh with `Ctrl+F5`.
8. Open **GCP Image Assistant** from the left navigation menu.

The ZIP contains a single top-level folder named `gcp-image-assistant-stable`.

## Usage

1. Select or enter the GCP coordinate reference system, for example `EPSG:4326` or `EPSG:32647`.
2. Load a GCP file or paste coordinate text.

   Latitude/longitude CSV example:

   ```csv
   name,longitude,latitude,z
   GCP01,100.501234,13.751234,12.40
   GCP02,100.502010,13.750820,12.55
   ```

   Projected-coordinate example:

   ```text
   EPSG:32647
   662345.120 1520754.440 12.400 GCP01
   662421.560 1520708.310 12.550 GCP02
   ```

3. Click **Choose drone images** and select the same original images that will be used in the WebODM task.
4. Select a GCP from the list on the left. Candidate images appear on the right.
5. Open the first candidate image. Use the yellow GPS/orientation estimate as a guide, then click the exact GCP center.
6. Open another candidate. The plugin displays a blue epipolar guide and automatically zooms toward the predicted area. Confirm the exact point again.
7. From the third observation onward, a valid triangulated result is displayed as a green 3D reprojection.
8. Use **Previous** and **Next** to move between control points.
9. Review the observation counts and classifications.
10. Click **Export gcp_list.txt**.
11. Create a WebODM task using the same original image files and the exported `gcp_list.txt`.

Image filenames in `gcp_list.txt` must match the uploaded filenames exactly, including letter case. Filenames containing spaces are not supported by the ODM whitespace-delimited format.

## Supported input formats

### CSV or TSV with a header

Recognized columns:

- Point name: `name`, `id`, `label`, `point`, `gcp`, `gcp_name`
- X: `x`, `easting`, `longitude`, `lon`, `lng`
- Y: `y`, `northing`, `latitude`, `lat`
- Z: `z`, `elevation`, `height`, `altitude`, `alt`

When the header contains `latitude` and `longitude`, the input CRS is treated as `EPSG:4326`.

### Whitespace-delimited coordinates

```text
EPSG:32647
x y z name
```

or:

```text
name x y z
```

### Existing ODM gcp_list.txt

```text
EPSG:32647
x y z pixel_x pixel_y image_name gcp_name
```

Rows sharing the same `gcp_name` are grouped into one control point.

## Candidate ranking

1. Images without valid camera GPS are excluded.
2. The plugin calculates the ground distance from each camera to the selected GCP.
3. AGL is selected in this order: XMP relative altitude, a reasonable camera-altitude minus GCP-Z difference, then the configured fallback AGL.
4. The plugin uses metadata FOV when available; otherwise it uses the fallback HFOV and image aspect ratio.
5. Gimbal yaw and pitch are used to estimate the camera footprint and predicted pixel.
6. Images whose estimated footprint contains the GCP are ranked before nearby fallback images.

Candidate ranking is an aid, not proof that a target is visible. Always inspect each image.

## Pre-alignment geometry assistance

The assistance workflow runs before WebODM alignment and depends on approximate EXIF/XMP camera metadata:

1. A pinhole camera is constructed in a local ENU frame using camera GPS, relative altitude, yaw, pitch, roll, and FOV.
2. The first confirmed image observation creates a viewing ray and an epipolar line in the target camera.
3. With at least two observations, the plugin calculates a least-squares intersection of the viewing rays.
4. The result is checked for ray-intersection angle, forward-camera direction, residual error, and reasonable spatial offset.
5. A valid 3D point is reprojected into the remaining images and shown with a search window and automatic zoom.
6. When metadata is incomplete or the geometry fails validation, the plugin falls back to the GPS/orientation estimate.

This pre-alignment result cannot match a full bundle adjustment from WebODM, Agisoft Metashape, or Pix4D. Accuracy depends on camera GPS, orientation, lens parameters, rolling shutter, and terrain. Always confirm the actual target center manually.

## Privacy and security

- Drone images are read with the Browser File API and are not uploaded to the plugin endpoint.
- For non-WGS84 GCP data, only `[x, y]` coordinate arrays and the CRS definition are sent to the same WebODM instance for conversion.
- Plugin pages and assets require an authenticated WebODM user.
- The coordinate-conversion endpoint validates inputs and accepts at most 10,000 points per request.
- The plugin has no CDN, analytics, or external network dependency.

## MVP limitations

- JPEG metadata has the best support. Browser-side GPS extraction may not work with every TIFF variant.
- XMP names differ by manufacturer; the parser primarily supports common fields and DJI metadata.
- Initial footprint ranking assumes locally flat terrain and does not use a DEM.
- The pre-alignment camera model does not apply full lens-distortion calibration.
- Camera altitude and GCP Z may use different vertical datums, so relative altitude is preferred.
- Images with EXIF orientation values other than 1 require extra pixel-coordinate verification.
- Selecting thousands of images may require substantial browser memory.
- ODM uses whitespace as a delimiter, so exported image filenames cannot contain spaces.
- Survey work should include multiple well-distributed observations per GCP and a manual review of the exported file.

## Developer tests

Node.js 18 or newer is recommended:

```bash
node tests/core.test.js
node tests/ui-init.test.js
```

Python checks:

```bash
python -m py_compile plugin.py
python -m unittest discover -s tests -p "test_*.py"
```

## Source structure

```text
.
├── __init__.py
├── crs.py
├── dist/
│   └── gcp-image-assistant-stable-0.1.19.zip
├── docs/
│   ├── images/
│   └── videos/                 # Tracked with Git LFS
├── manifest.json
├── plugin.py
├── public/
│   ├── app.js
│   ├── assistant-core.js
│   └── style.css
├── templates/
│   └── index.html
└── tests/
    ├── core.test.js
    ├── test_crs.py
    └── ui-init.test.js
```

## License

AGPL-3.0-or-later. See `LICENSE.md`.
