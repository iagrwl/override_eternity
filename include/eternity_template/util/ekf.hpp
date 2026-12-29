#pragma once
#include <cstdint>

// kalman filter on x/y. lemlib odom predicts, the distance sensors correct it against
// the walls, heading stays the imu's. see ekf.cpp
namespace ekf {
struct Decision {
    const char* status = "pending";
    int32_t mm = -1, size = -1, confidence = -1;
    float expected = -1, gain = 0;
};
struct Diagnostics {
    uint32_t tick = 0;
    float sdX = 0, sdY = 0;
    Decision sensors[3]; // front, right, left
};
Diagnostics diagnostics();
struct Applied { float x, y; bool enabled; };
unsigned revision();
Applied applied();
void start(bool correct = true); // false = only log what it would have changed
void setCorrections(bool correct);
void update(bool correct);       // one 20 ms step, run by the task
}
