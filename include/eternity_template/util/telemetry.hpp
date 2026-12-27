#pragma once

namespace routeLog {
// CSV reset_mask. Combine sensors with | when both contribute to a correction.
enum ResetSource : unsigned { Front = 1, Right = 2, Back = 4, Left = 8, FrontReference = 16 };
void markReset(unsigned sources);
// Apply a position-only wall correction and track its translation for replay.
void applyReset(float x, float y, float heading, unsigned sources);
void init();
const char* exportUsb();
void start();
void startMatch();
void finish();
void driverStarted();
void disabled();
}
void printPose(const char *label = "");
