<h1 style="font-size: 100px;">eternity repo clone directions</h1>

### This repository contains code for team 42824A Eternity's Robot, below are instructions to get this code onto your computer:

See the [PID auto tuner guide](PID_AUTO_TUNER_GUIDE.md) for tuning the drivetrain in a separate program slot.

## Record and replay a route

No robot handy? Follow the [three_pin_C replay test guide](route_sim/REPLAY_TESTING.md) using the included synthetic CSVs.

1. Insert a microSD card in the brain. Build and upload the normal program with `PID_AUTO_TUNER` set to `0`.
2. Run competition autonomous or a routine from the brain's AUTON or TOOLS page. The recorder starts automatically. A short first test with the dummy route makes it easy to check the file and the axes.
3. **Wait for the LOG page or terminal to show `Saved /usd/run00001.csv` and a sample count** before removing the card, stopping the program, or starting another run. Each run uses the next available numbered CSV in the card root. A run started while the recorder is busy still drives but skips recording.
4. Open [route_sim/index.html](route_sim/index.html) in a browser. Click **Load run CSV** or drop the file onto the page. Files stay local. Use Play, the speed buttons, or drag the timeline or a distance plot. Left and right arrows step between samples. **Sensors** toggles the measured rays.

The [recorder](src/util/telemetry.cpp) targets 10 ms per sample and uses a fixed 12,001-sample RAM buffer (about two minutes). It keeps the first samples if the buffer fills and reports truncation. It waits for the last chassis motion on normal completion. Disable or a brain abort ends capture early.

Brain tests save immediately after capture. With a competition connection, the recorder holds autonomous samples in RAM through the period break and driver control. It saves when driver control is disabled. For an autonomous-only switch test, disable and unplug the switch with the program still running to release the pending save. Stopping the program or losing power before the save completes can lose the run.

| CSV columns | Meaning |
| --- | --- |
| `elapsed_ms` | Actual milliseconds since route entry. Sampling jitter and skipped ticks are visible. |
| `x_in`, `y_in`, `theta_deg` | LemLib pose including any `setPose` corrections. Field center is (0, 0), +X is right, +Y is up, and heading increases clockwise from +Y. |
| `front_mm`, `right_mm`, `back_mm`, `left_mm` | Raw PROS readings in millimeters. 9999 means no return. Device errors and missing returns leave gaps in the plots. Polling every 10 ms can read the same sensor update more than once. |

The replay shows estimated pose. Sensor endpoints use the offsets in `distSensorReset.cpp`. The field objects stay at their initial positions. Amber ticks mark possible resets or timing gaps, using thresholds of 4 inches and 50 ms between samples. For a future camera comparison, align the camera clock to a shared event and convert camera positions into this field coordinate system. The CSV clock is relative to the route and has no camera synchronization yet.

After editing the viewer, rebuild with `python route_sim/build.py`. Run the replay tests with `node --test route_sim/replay.test.js`.

## **Project Setup Guide**

This guide walks you through getting this code on your local machine.

### **Requirements:**

[PROS CLI + VS Code Extension](https://pros.cs.purdue.edu/v5/getting-started/index.html)

[Git](https://github.com/git-guides/install-git)

## 1. Clone the Repository

### Navigate to your desired folder (e.g., Desktop)
  1. Click on a folder
  2. Click on the 3 dots near the top of your screen
  3. Click on **"Copy Path"**

![Copy Path](https://static1.howtogeekimages.com/wordpress/wp-content/uploads/2024/01/3-copy-path-file-explorer-toolbar-option.jpg)

Then, go to your terminal (ex. Git CMD, VSC Terminal, etc.) and type:

cd ***-insert your copied path here-***

### Clone the repo
Enter the following commands into your terminal:

git clone https://github.com/iagrwl/pushbackGreatPlanes.git
cd pushbackGreatPlanes

## 2. Open in VS Code

  1. Open VS Code.
  2. Go to File > Open Folder.
  3. Select the folder you just cloned.

d compiled files and ensures a clean build.

# Done!



