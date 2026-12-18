#pragma once

// Enable only for a dedicated tuning slot. Leave disabled for competition.
#define PID_AUTO_TUNER 0

namespace pidAutoTuner {
void initialize();
void opcontrol();
void stopDrive();
}
