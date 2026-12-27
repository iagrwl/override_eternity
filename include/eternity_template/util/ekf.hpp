#pragma once

// kalman filter on x/y. lemlib odom predicts, the distance sensors correct it against
// the walls, heading stays the imu's. see ekf.cpp
namespace ekf {
struct Applied { float x, y; bool enabled; };
unsigned revision();
Applied applied();
void start(bool correct = true); // false = only log what it would have changed
void setCorrections(bool correct);
void update(bool correct);       // one 20 ms step, run by the task
}
