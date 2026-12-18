# PID Auto Tuner: Setup and Usage Guide

This program tunes the turning (angular) and driving (lateral) PID gains for a
**PROS + LemLib** drivetrain on its own. It drives the robot through repeated
test moves, scores each one on speed, overshoot and final error, and keeps the
gains that score best. At the end it gives you numbers you can paste straight
into your own code.

> **The most important rule: tune ANGULAR first, then LATERAL, in the same
> session.** Start the program, run angular, and when it finishes go straight on
> to lateral **without restarting the program**. Lateral tuning uses the turning
> PID to keep the robot driving straight, so it needs your tuned angular values
> already loaded. Details are in step 3 below.

---

## 1. Build a tuning slot

1. In [pidAutoTuner.hpp](include/eternity_template/auton/pidAutoTuner.hpp), change `#define PID_AUTO_TUNER 0` to `#define PID_AUTO_TUNER 1`.
2. Run `pros make` and upload to an unused slot with e.g. `pros upload --slot 2`. Check that the slot is free first.
3. Restore the flag to **0** and run `pros make` again before uploading competition code. The uploaded tuning slot stays available.

The tuning build takes over the brain and controller screens. Autonomous is empty and normal driver controls, lift homing and mechanism tasks are off. Secure the lift before starting. The tuner shares the chassis, sensors, drive curves, exit conditions and starting gains in [setup.hpp](include/eternity_template/setup.hpp).

## 2. Prepare the robot

Use a charged battery, accurate odometry, room to spin and at least 4 feet of clear space along the drive lane. Leave extra room for overshoot. Open `pros terminal` for trial logs and final gains.

Adjust test constants near the top of [pidAutoTuner.cpp](src/auton/tests/pidAutoTuner.cpp). Defaults are 20 angular trials at 90 degrees and 16 lateral trials at 24 inches per search. Keep turn targets well below 180 degrees because heading wraps there. The scoring weights control how much overshoot and final error count against speed.

## 3. Running it

### Startup
1. Put the robot on the floor with space around it and run the program.
   - Use **driver control**: on a field controller set it to driver, or just run it from the brain.
2. If a tracking wheel or the IMU isn't detected, it shows **ODOM SENSOR MISSING** and waits. Plug it in, or press **A** to carry on anyway (not recommended).
3. It calibrates the IMU. **Don't touch the robot until "Calibrating..." goes away.**

### The menu
- **Sticks** (left Y = forward/back, right X = turn) drive the robot so you can line it up.
- **Up / Down** change the number of runs (1 to 5, default 3). More runs is more reliable but takes longer and heats the motors.
- **Left arrow** = tune turning (angular). **Right arrow** = tune lateral.
- Whichever way the robot is facing when you start counts as heading 0.

### Step A: Tune ANGULAR first (Left arrow)
1. Line the robot up with room to spin, then press **Left**.
2. **Relay test:** the robot wiggles back and forth on the spot a few times. This measures how your drive responds and works out the starting gains.
3. **Search:** it then turns 90° and back over and over, nudging kP and kD each time and keeping whatever scores better.
4. With more than 1 run, it stops between runs with **"RESET robot A:go"**. Push or drive the robot back to its start spot and press **A**.
5. After the last run it does a **compare**: it re-tests each run's result 5 times and picks the one with the lowest average.
6. It shows the best gains as **`angular_controller: kP __ kI 0 kD __`**. **Write these down.** Then press **A** to go back to the menu.

**Do not restart the program.** The winning angular gains are now loaded in memory.

### Step B: Tune LATERAL second (Right arrow), in the same session
1. Back at the menu, line the robot up facing down your **4 ft+ clear lane** and press **Right**.
2. The **steering gains** screen appears. It shows the turning gains lateral will use to hold the robot straight. **They should already be the angular values you just tuned.**
   - Check that they match what you wrote down, then press **A** to start.
   - **Don't press X.** X resets them to the defaults from the code, which throws away your tuned angular values.
   - If you *did* restart, use the **left stick to set kP and the right stick to set kD** until they match your tuned angular values, then press **A**. (B goes back to the menu.)
3. It drives 24" forward and back over and over, tuning kP and kD the same way, with resets between runs and a compare at the end.
4. It shows the best gains as **`lateral_controller: kP __ kI 0 kD __`**. Write these down.

### Controls during tuning

| Button | What it does |
|---|---|
| **B** | Abort the search. Press A if a result screen appears. The best gains so far are kept or shown. |
| **Y** | **Pause.** The drive goes limp, so you can push or drive the robot back if it drifted or hit something. **Y** again resumes and redoes *only* the move it paused on, so a bad move doesn't count. |
| **A** | Carry on at "RESET robot" screens and result screens. While it's waiting to cool, A skips the wait (not recommended). |
| **R1** | Flip the controller screen between **tuner status → motor temps → pose/battery**. Works at any time. |

### Motor heat
Hot V5 motors lose torque, which makes trial results meaningless. Before every
trial, if any drive motor is at 55°C or above, the tuner stops and shows
**"Cooling"** until they're all back to 50°C. Point a fan at the motors. The
brain's bottom bar shows battery and drive temperature: green is fine, yellow
is warm, and red is losing power.

## 4. Apply the results

In [setup.hpp](include/eternity_template/setup.hpp), update the first three arguments of `angular_controller` and `lateral_controller` with the displayed kP, **0** for kI and the displayed kD. Leave the other arguments unchanged. The tuner runs with zero integral gain even though the original lateral controller uses 0.25. Results live in RAM and never overwrite your source.

Verify `PID_AUTO_TUNER` is **0**, rebuild, and test your usual autonomous routes. Rebuild the tuning slot too if you want X to restore the new defaults.

## 5. Tips and troubleshooting

- **Run order matters: angular, then lateral, same session.** If you re-tune angular later, re-tune lateral afterwards too.
- **Same conditions as matches:** use the same field tiles or surface and a charged battery. Keep the brain powered between searches.
- **"Relay failed: swing too big"** → lower `RELAY_POWER`. **"no swing" / "swing too small"** → raise it. If the relay fails, angular simply starts from your code gains instead, so it still works.
- **Pose numbers jump to huge values** → a tracking wheel or the IMU is unplugged or on the wrong port. Check the startup warning.
- **Robot curves badly during lateral** → your angular gains aren't loaded (check the steering screen), or your odometry or tracking wheel offsets are wrong.
- **Results vary a lot between runs** → use more runs, let the motors cool, and check for a wheel or motor that's rubbing or dragging.
- The final numbers are a strong starting point, not gospel. Run your autons with them and adjust slightly by hand if needed.
