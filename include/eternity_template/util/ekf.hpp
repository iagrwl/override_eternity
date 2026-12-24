#pragma once

// kalman filter on x/y. lemlib odom predicts, the four distance sensors correct it against
// the walls, heading stays the imu's. see ekf.cpp
namespace ekf {
void start(bool correct = true); // false = only log what it would have changed
void update(bool correct);       // one 20 ms step, run by the task
}
