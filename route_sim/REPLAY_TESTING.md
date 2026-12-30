## Plan an autonomous route

Open [Planner](planner.html) directly in a browser, or select Planner from the replay header.
The gold S starts at the 3-Pin C pose. Drag it or enter the measured robot center.
Choose a movement, then click the field to append it. Use the gold handle to adjust
the starting heading, a pose arrival heading or an in-place turn. A face-point
step aims at the numbered target while the robot stays at its previous position.

For **Swing to point** or **Swing to heading**, choose **Lock left** or **Lock right**.
The gold dot marks the stationary side. The preview assumes an 11-inch track width
and the shortest turn. Swing to point aims at the marker, with Reverse aiming the rear.
Aim outside the 5.5-inch pivot circle so the robot can face the point.

Select a step to edit coordinates, reverse, speed limits, timeout or pose lead.
Use **+ Wait** to append a delay. The arrows reorder steps. **Preview** advances at
a fixed pace per command with interpolated headings and illustrative curves. It
doesn't predict timing, collisions, wheel slip, controller response or early exits.

**Save plan** downloads editable JSON. The browser also tries to remember the last
plan locally. **Copy code** uses LemLib's asynchronous default, including for
older plans. Uncheck **Async** on a movement to wait for it to finish before
the next statement. A delay after an async movement can overlap that movement.
Paste it inside a route in src/auton and add any lift and claw commands yourself.
Check the start pose, clearances and timeouts on the robot before a match.

## Inspect a filter update

Open a new CSV or click **Try EKF demo** for illustrative data. At 3.5 seconds in the demo
the right sensor sees an obstruction. Pause and step with the arrow keys.

The decision panel and rays use the most recent filter update. Raw plots sample independently.
Rows with the same ekf_tick_ms describe one update (Brain uptime in milliseconds).
Count distinct ticks when calculating acceptance rates. Older files have no decision data.

- Green indicates a measurement used for X or Y. Gain is the fraction of the projected discrepancy used.
- Red indicates an outlier or device error. Amber indicates turning, motion along the beam or oblique incidence.
- Gray indicates a corner or range exclusion. Missing returns have no ray.
- Measured and expected ranges are in inches from the sensor face. Expected range uses the predicted first wall hit.
- Purple means the small-object check rejected an otherwise eligible reading. Try the demo at 5.5 seconds.
  Relative sizes 0–44 are rejected. Unknown sizes bypass this check. Confidence is diagnostic only.
  Older recordings keep their original decisions.
- The X and Y standard deviations describe filter uncertainty after the update. They do not measure actual position error.

## Save a practice run over USB on Windows

1. Upload the updated robot program once. Use **Auton > TEST RUN** with field control disconnected.
2. After the run, keep the program running. Starting another recording replaces the RAM buffer.
3. Close PROS Terminal and any other serial monitors. Connect the Brain directly by USB.
4. Double-click **Receive USB.cmd** in this folder. Wait for "Listening", then tap **TOOLS > USB EXPORT** on the Brain.
5. Wait for **Saved** on the computer. Drop the newest CSV from **recordings** onto **index.html** opened in a browser.

If detection fails, find the VEX User Port in Windows Device Manager under Ports.
From this folder run `& ".\Receive USB.cmd" -Port COM5` in PowerShell, replacing COM5 with the actual User Port.
If interrupted, wait until the Brain finishes sending, restart the receiver and tap USB EXPORT again.
The transfer takes at least 5 ms per sample. A 15-second recording takes about 8 seconds or more.
Avoid starting another test during export because the recorder is busy.
The optional SD copy still saves automatically when a card is installed.

## Compare EKF and raw odometry

Open index.html and click **Try EKF demo** for an illustrative eight-second drive.
For a real comparison, use **Open CSV** with the USB recording or an SD card runNNNNN.csv.
The solid green path follows the recorded pose. Dashed cyan reconstructs raw odometry
by removing EKF translations and manual distance resets during the run. Both share
the recorded heading. To isolate EKF corrections, run without manual resets.
The gap measures disagreement. Check accuracy against a measured field position.
Older logs only support removing recorded manual resets when those offsets are present.

# Test a three_pin_C replay without the robot

These synthetic CSVs capture an earlier version of the red [three_pin_C(true)](../src/auton/match_routes/three_pin.cpp) route. The robot starts on the left wall facing right. The viewer replays stored samples, so later edits to your C++ code won't change these paths. Everything runs offline.

## 1. Play a 15-second match

1. Double-click [index.html](index.html) in the `route_sim` folder to open it in Chrome or Edge.
2. The [match sample](samples/synthetic_three_pin_C_red_match.csv) is already loaded. To switch runs, click **Open CSV** or drop a CSV onto the page. Click **Load sample** to return.
3. Check for **1,501 samples**, **0 trail breaks**, and **15.00 s** total. Both endpoints count.
4. Click **Play** or press Space. The bright trail shows the robot's estimated path so far. The faint trail shows the remaining route. Toggle **Rays** to hide or show the colored sensor lines.
5. Drag the timeline or any sensor plot to seek. Use the left and right arrows to step one sample at a time. The elapsed time appears next to the play controls. Home and End jump to the first and last samples.

| Time (ms) | Expected result |
| ---: | --- |
| 0 | X = −61.50 in, Y = 0.00 in, heading = 90°. Back reads 165 mm, both sides read 1,664 mm, and front says **No return**. |
| 3,490 | Near the first drop, the robot faces down at about 181°. Right reads 459 mm. |
| 8,400 | The corrected pose is about (−43.49, −22.62) in. The dashed cyan robot is at (−43.04, −22.10) in. |
| 14,350 | Near the third drop, heading reads about 367°. The logged angle continues past 360°, so the robot faces about 7° clockwise from up. |
| 15,000 | Playback ends mid-turn near (−44.59, −50.22) in, heading 289.91°. |

## 2. Inspect a distance reset

Use **Resets** below the sensor plots to pause at any pink triangle. Check **Rays** to see the highlighted sensors. Their lines turn solid pink for 0.6 seconds of replay time or until another reset occurs. The first two corrections are just 40 ms apart, so try each from the menu.

| Match sample time | Sensors used |
| --- | --- |
| 0.530 s | Right and left together |
| 0.570 s | Back |
| 2.690 s | Right |
| 8.400 s | Front and left together |

Even the first reset, which leaves the position unchanged, gets a marker. The sample labels come from the original simulation events. On the brain, the recorder tags the first sample after each correction. Multiple sources between two samples share a marker. A **Front reference** label means the skills route used a saved correction, so no live ray is highlighted for that source.

### Compare with uncorrected odometry

1. Leave **Without resets** checked. At the start, the green and dashed cyan robots overlap.
2. Select **8.400 s · Front + Left** in **Resets** and check **Zoom**. The gap should read **0.69 in**. The white dot marks the recorded position and the cyan ring marks the position without distance corrections.
3. Toggle **Without resets** off to view the recorded path alone. Turn it back on and press Home to see the gap return to zero.

The comparison keeps the same heading and travel between samples. Only the X and Y corrections are removed. The demo uses the before and after positions from the original simulation, with the corrected pose shown on the reset frame. For real runs, upload the updated robot program before recording so the CSV includes `reset_dx_in` and `reset_dy_in`.

## 3. Compare the full route

Load [synthetic_three_pin_C_red_full.csv](samples/synthetic_three_pin_C_red_full.csv). The first 15 seconds match the previous CSV exactly. The simulated last turn runs until **15,500 ms** and ends near **269.72°**. The full file has **1,551 samples**. This timing comes from the simulator. Use a real recording to assess match timing on the robot.

## 4. Test drift and missing data

Load [synthetic_three_pin_C_red_drift.csv](samples/synthetic_three_pin_C_red_drift.csv). This simulation uses 2% tracking distance error and 0.5% IMU rotation error. The route responds to those estimates, so its path and timing change. Two additional faults were inserted into the exported CSV.

- **3,000–3,490 ms** — the right sensor shows **Sensor error** and its ray disappears. At 3,500 ms it reads 454 mm again.
- **10,000 → 10,100 ms** — step forward once from 10,000 ms. The next sample has a 100 ms interval. Expect one amber tick, one trail break, and **1,492 samples** total.

The sample sensor model sees walls only. A distance over 2,000 mm produces `9999` (**No return**). The injected sensor error uses `2147483647`. The field is a static reference. The robot log contains pose and distances only.

## 5. Optional developer checks

From the repository root, run the tests with Node.js. The supplied CSVs are ready to use without regenerating them.

```sh
node --test route_sim/replay.test.js
```

Keep `index.html`, `src`, and `samples` together. There is no build step or local server to start.
