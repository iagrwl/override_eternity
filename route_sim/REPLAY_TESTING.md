# Test a three_pin_C replay without the robot

These three CSVs come from running [three_pin_C(true)](../src/auton/match_routes/three_pin.cpp) through the project's Override simulator. The red route starts on the left wall facing right. The files contain estimated pose and four simulated wall distances at 10 ms intervals. You can use them offline with a browser.

## 1. Play a 15-second match

1. Double-click [index.html](index.html) in the `route_sim` folder to open it in Chrome or Edge.
2. Click **Load run CSV** and choose [synthetic_three_pin_C_red_match.csv](samples/synthetic_three_pin_C_red_match.csv) from the `samples` folder. Dragging the CSV onto the page also works.
3. Check for **1,501 samples**, **0 trail breaks**, and **15.00 s** total. Both endpoints count.
4. Click **Play**. The bright trail shows the robot's estimated path so far. The faint trail shows the remaining route. Click **Sensors** to hide or show the colored rays.
5. Pause and drag a sensor plot to seek. Use the left and right arrows to step one sample at a time. Watch the **Time · ms** readout for exact checkpoints.

| Time (ms) | Expected result |
| ---: | --- |
| 0 | X = −61.50 in, Y = 0.00 in, heading = 90°. Back reads 165 mm, both sides read 1,664 mm, and front says **No return**. |
| 3,490 | Near the first drop, the robot faces down at about 181°. Right reads 459 mm. |
| 8,400 → 8,410 | The route corrects its pose from about (−43.03, −22.10) to (−43.48, −22.62) in. The correction is small enough to keep the trail continuous. |
| 14,350 | Near the third drop, heading reads about 367°. The logged angle continues past 360°, so the robot faces about 7° clockwise from up. |
| 15,000 | Playback ends mid-turn near (−44.59, −50.22) in, heading 289.91°. |

## 2. Compare the full route

Load [synthetic_three_pin_C_red_full.csv](samples/synthetic_three_pin_C_red_full.csv). The first 15 seconds match the previous CSV exactly. The simulated last turn runs until **15,500 ms** and ends near **269.72°**. The full file has **1,551 samples**. This timing comes from the simulator. Use a real recording to assess match timing on the robot.

## 3. Test drift and missing data

Load [synthetic_three_pin_C_red_drift.csv](samples/synthetic_three_pin_C_red_drift.csv). This simulation uses 2% tracking distance error and 0.5% IMU rotation error. The route responds to those estimates, so its path and timing change. Two additional faults were inserted into the exported CSV.

- **3,000–3,490 ms** — the right sensor shows **Sensor error** and its ray disappears. At 3,500 ms it reads 454 mm again.
- **10,000 → 10,100 ms** — step forward once from 10,000 ms. The next sample has a 100 ms interval. Expect one amber tick, one trail break, and **1,492 samples** total.

The sensor model sees walls only. A distance over 2,000 mm produces `9999` (**No return**). The injected sensor error uses `2147483647`. Pins stay in their starting positions during CSV replay because the recorder only logs pose and ranges. The synthetic tests exercise playback and parsing. Hardware timing, SD writes, and camera alignment still require separate checks.

## 4. Optional developer checks

From the repository root, run the tests with Node.js. The supplied CSVs are ready to use without regenerating them.

```sh
node --test route_sim/replay.test.js
```

After editing the red route, regenerate all three sample files and rebuild the browser page with the following commands. Route changes may shift the checkpoints above.

```sh
node route_sim/generate_samples.js
python route_sim/build.py
```
