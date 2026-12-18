#pragma once

namespace routeLog {
void init();
void start();
void startMatch();
void finish();
void driverStarted();
void disabled();
}
void printPose(const char *label = "");
