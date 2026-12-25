#pragma once

// Skills routines validate the applied jump and log the final source themselves.
bool resetPos(const char* sensorName, bool logReset = true);
// two-sided version: uses left + right sensors together and rejects itself if they disagree
// with the field width by more than spanToleranceIn. see distSensorReset.cpp
bool resetPosBetweenSides(double spanToleranceIn = 6.0);
float wallDistance(bool shouldPrint, bool useRightSensor, bool testing);
