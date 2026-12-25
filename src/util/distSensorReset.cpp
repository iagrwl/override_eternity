#include "main.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <iomanip>

namespace {
constexpr double fieldHalfSizeIn = 71.0;
constexpr double mmPerIn = 25.4;
constexpr double frontOffsetIn = 5.25;
constexpr double sideOffsetIn = 5.5;
constexpr double backOffsetIn = 5.0;
constexpr double pi = 3.14159265358979323846;
} // namespace

bool resetPos(const char* sensorName, bool logReset) {
    pros::Distance* sensor = nullptr;
    routeLog::ResetSource source;
    double sensorOffsetIn = 0.0;
    double sensorAngleOffsetDeg = 0.0;

    if (sensorName == nullptr) {
        printf("resetPos: sensor name cannot be null\n");
        return false;
    }
    if (std::strcmp(sensorName, "front") == 0) {
        sensor = &frontDistance;
        source = routeLog::Front;
        sensorOffsetIn = frontOffsetIn;
    } else if (std::strcmp(sensorName, "left") == 0) {
        sensor = &leftDistance;
        source = routeLog::Left;
        sensorOffsetIn = sideOffsetIn;
        sensorAngleOffsetDeg = -90.0;
    } else if (std::strcmp(sensorName, "right") == 0) {
        sensor = &rightDistance;
        source = routeLog::Right;
        sensorOffsetIn = sideOffsetIn;
        sensorAngleOffsetDeg = 90.0;
    } else if (std::strcmp(sensorName, "back") == 0) {
        sensor = &backDistance;
        source = routeLog::Back;
        sensorOffsetIn = backOffsetIn;
        sensorAngleOffsetDeg = 180.0;
    } else {
        printf("resetPos: unknown sensor '%s'; use front, back, left, or right\n", sensorName);
        return false;
    }

    int32_t readings[3];
    int readingCount = 0;
    for (int i = 0; i < 3; i++) {
        int32_t reading = sensor->get();
        if (reading > 0 && reading < 9999) {
            readings[readingCount++] = reading;
        }
        if (i < 2) pros::delay(20);
    }
    if (readingCount == 0) {
        printf("resetPos(%s): no valid distance reading\n", sensorName);
        return false;
    }

    std::sort(readings, readings + readingCount);
    double distanceIn = readings[readingCount / 2] / mmPerIn;
    if (readingCount == 2) {
        distanceIn = (readings[0] + readings[1]) / (2.0 * mmPerIn);
    }

    lemlib::Pose pose = chassis.getPose();
    double angleRad = (pose.theta + sensorAngleOffsetDeg) * pi / 180.0;
    double directionX = std::sin(angleRad);
    double directionY = std::cos(angleRad);
    double sensorX = pose.x + sensorOffsetIn * directionX;
    double sensorY = pose.y + sensorOffsetIn * directionY;

    double distanceToXWall = 1e9;
    double distanceToYWall = 1e9;
    double xWall = 0.0;
    double yWall = 0.0;
    if (directionX > 1e-6) {
        xWall = fieldHalfSizeIn;
        distanceToXWall = (xWall - sensorX) / directionX;
    } else if (directionX < -1e-6) {
        xWall = -fieldHalfSizeIn;
        distanceToXWall = (xWall - sensorX) / directionX;
    }
    if (directionY > 1e-6) {
        yWall = fieldHalfSizeIn;
        distanceToYWall = (yWall - sensorY) / directionY;
    } else if (directionY < -1e-6) {
        yWall = -fieldHalfSizeIn;
        distanceToYWall = (yWall - sensorY) / directionY;
    }

    if (distanceToXWall <= 0.0 && distanceToYWall <= 0.0) {
        printf("resetPos(%s): sensor is not aimed toward a field wall\n", sensorName);
        return false;
    }

    double measuredDistanceIn = distanceIn + sensorOffsetIn;
    if (distanceToXWall > 0.0 && distanceToXWall <= distanceToYWall) {
        double x = xWall - measuredDistanceIn * directionX;
        if (std::abs(x) > fieldHalfSizeIn) {
            printf("resetPos(%s): reading implies invalid x position %.2f\n", sensorName, x);
            return false;
        }
        routeLog::applyReset(x, pose.y, pose.theta, logReset ? source : 0u);
        printf("resetPos(%s): x=%.2f in, y=%.2f in, heading=%.1f deg\n",
               sensorName, x, pose.y, pose.theta);
    } else if (distanceToYWall > 0.0) {
        double y = yWall - measuredDistanceIn * directionY;
        if (std::abs(y) > fieldHalfSizeIn) {
            printf("resetPos(%s): reading implies invalid y position %.2f\n", sensorName, y);
            return false;
        }
        routeLog::applyReset(pose.x, y, pose.theta, logReset ? source : 0u);
        printf("resetPos(%s): x=%.2f in, y=%.2f in, heading=%.1f deg\n",
               sensorName, pose.x, y, pose.theta);
    } else {
        printf("resetPos(%s): unable to determine the wall\n", sensorName);
        return false;
    }

    return true;
}

// median of the valid readings in a buffer, in inches. returns a negative number if there were none
static double medianIn(int32_t* readings, int count) {
    if (count == 0) return -1.0;
    std::sort(readings, readings + count);
    if (count % 2 == 1) return readings[count / 2] / mmPerIn;
    return (readings[count / 2 - 1] + readings[count / 2]) / (2.0 * mmPerIn);
}

// resets the axis the robot is sideways to, using the left AND right sensors at the same time.
//
// one sensor gives   position = wall - distance, so any error in the reading or in the assumed
// wall position goes straight into the pose. two opposite sensors give
//     position = (distance to the negative wall - distance to the positive wall) / 2
// where the wall position cancels out, and so does any error both sensors share (like both
// reading a few percent long at range). it also checks itself: the two distances plus the robot
// must add up to the field width. if they don't (something is in a beam, or a sensor is off)
// nothing is changed and it returns false, so the caller keeps the pose it already had.
bool resetPosBetweenSides(double spanToleranceIn) {
    constexpr int samples = 10;
    int32_t leftReadings[samples];
    int32_t rightReadings[samples];
    int leftCount = 0;
    int rightCount = 0;
    for (int i = 0; i < samples; i++) {
        int32_t l = leftDistance.get();
        int32_t r = rightDistance.get();
        if (l > 0 && l < 9999) leftReadings[leftCount++] = l;
        if (r > 0 && r < 9999) rightReadings[rightCount++] = r;
        if (i < samples - 1) pros::delay(20);
    }
    double leftIn = medianIn(leftReadings, leftCount);
    double rightIn = medianIn(rightReadings, rightCount);
    if (leftIn < 0 || rightIn < 0) {
        printf("resetPosBetweenSides: no valid reading (left %d/%d, right %d/%d samples)\n",
               leftCount, samples, rightCount, samples);
        return false;
    }

    // direction the right sensor points; the left sensor points the opposite way
    lemlib::Pose pose = chassis.getPose();
    double angleRad = (pose.theta + 90.0) * pi / 180.0;
    double directionX = std::sin(angleRad);
    double directionY = std::cos(angleRad);
    bool isXAxis = std::abs(directionX) > std::abs(directionY);
    double along = isXAxis ? directionX : directionY; // how much of the beam runs along that axis
    if (std::abs(along) < 0.94) { // more than ~20 deg off square: too slanted to trust
        printf("resetPosBetweenSides: heading %.1f is not square to the walls\n", pose.theta);
        return false;
    }

    // distances from the robot centre to each wall, measured along the axis
    double rightWallIn = (rightIn + sideOffsetIn) * std::abs(along);
    double leftWallIn = (leftIn + sideOffsetIn) * std::abs(along);
    double toNegativeWall = along < 0 ? rightWallIn : leftWallIn;
    double toPositiveWall = along < 0 ? leftWallIn : rightWallIn;

    double span = toNegativeWall + toPositiveWall;
    double position = (toNegativeWall - toPositiveWall) / 2.0;
    double fromNegativeOnly = -fieldHalfSizeIn + toNegativeWall;
    double fromPositiveOnly = fieldHalfSizeIn - toPositiveWall;
    const char* axis = isXAxis ? "x" : "y";

    printf("resetPosBetweenSides: left %.2f in, right %.2f in, span %.2f in (expected %.1f)\n",
           leftIn, rightIn, span, 2.0 * fieldHalfSizeIn);
    printf("resetPosBetweenSides: %s = %.2f (one sensor alone would say %.2f or %.2f, pose had %.2f)\n",
           axis, position, fromNegativeOnly, fromPositiveOnly, isXAxis ? pose.x : pose.y);

    if (std::abs(span - 2.0 * fieldHalfSizeIn) > spanToleranceIn) {
        printf("resetPosBetweenSides: span is off by %.2f in, rejecting and keeping %s = %.2f\n",
               span - 2.0 * fieldHalfSizeIn, axis, isXAxis ? pose.x : pose.y);
        return false;
    }

    routeLog::applyReset(isXAxis ? position : pose.x, isXAxis ? pose.y : position,
                         pose.theta, routeLog::Left | routeLog::Right);
    return true;
}

// reads a side distance sensor, works out which wall it's facing from the robot's
// heading, and snaps that axis of the odom pose to the wall (walls at +/-71 in).
float wallDistance(bool shouldPrint = false, bool useRightSensor = true, bool testing = false) {
    float offsetX = useRightSensor ? 1.6 : 1.6;
    float offsetY = useRightSensor ? -0.5 : 2.0;

    float distanceIn = (useRightSensor ? rightDistance.get() : leftDistance.get()) / 25.4 + offsetX;

    float angDeg = chassis.getPose().theta;
    float angRad = angDeg * M_PI / 180.0;

    float angle = fmod(angDeg, 360.0);
    if (angle < 0) angle += 360.0;

    float rotatedX = offsetX * cos(angRad) - offsetY * sin(angRad);
    float rotatedY = offsetX * sin(angRad) + offsetY * cos(angRad);

    // which axis the sensor is looking down, and which wall (+71 or -71) for the right
    // sensor; the left sensor faces the opposite wall.
    bool isXAxis = (angle >= 315 || angle < 45) || (angle >= 135 && angle < 225);
    int wallSign = (angle >= 315 || angle < 45) || (angle >= 225 && angle < 315) ? 1 : -1;
    if (!useRightSensor) wallSign = -wallSign;

    float correctedDist = isXAxis ? distanceIn * fabs(cos(angRad)) + fabs(rotatedX)
                                  : distanceIn * fabs(sin(angRad)) + fabs(rotatedY);
    float finalPos = wallSign * (71 - correctedDist);

    lemlib::Pose pose = chassis.getPose();
    float odomPos = isXAxis ? pose.x : pose.y;
    float error = odomPos - finalPos;   // + means odom thinks it's further positive than the sensor does

    if (!testing) {
        routeLog::applyReset(isXAxis ? finalPos : pose.x, isXAxis ? pose.y : finalPos,
                             pose.theta, useRightSensor ? routeLog::Right : routeLog::Left);
    }

    if (shouldPrint) {
        std::cout << std::fixed << std::setprecision(2)
              << "Distance: " << (distanceIn - offsetX) << "\n"
              << "Corrected: " << correctedDist << ", Axis: " << (isXAxis ? "X" : "Y") << "\n"
              << "Reset pos: " << finalPos << "\n"
              << "raw" << distanceIn - offsetX << std::endl;
    }

    return finalPos;
}
