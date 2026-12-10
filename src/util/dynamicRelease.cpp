#include "main.h"

// tune these on the robot
static const uint32_t sampleMs      = 50;
static const double   stallDeltaDeg = 0.5;   // lift moving less than this per sample = not moving
static const double   stallErrorDeg = 15.0;  // target this far below the lift = the PID is pushing down
static const uint32_t slackMs       = 500;   // lowering time allowed on top of the ramp when no timeout is given
static const uint32_t clawOpenMs    = 300;   // time for the claw to open before the lift drops away
static const double   homeTolDeg    = 3.0;
static const uint32_t homeTimeoutMs = 400;   // longest wait for the lift to reach targetHeight after letting go

// Blocking. Lowers the lift toward targetHeight (lift degrees, same units as liftTarget) at
// speed (degrees per second) until the pin is resting on the goal, opens the claw, then sends
// the lift on to targetHeight.
// timeoutMs is the longest the lowering may take before it lets go anyway (0 = ramp time + slack).
//   dynamicRelease(0, 40);       // lower to 0 at 40 deg/sec
//   dynamicRelease(0, 40, 800);  // same, but let go after 800 ms at the latest
void dynamicRelease(double targetHeight, double speed, int timeoutMs) {
    if (speed <= 0) speed = 1;

    // 1. walk the lift target down until the pin is resting on the goal
    double target = liftAngle();
    double lastAngle = target;
    liftPidOn = true;
    uint32_t lowerMs = (uint32_t)(std::max(0.0, target - targetHeight) / speed * 1000.0) + slackMs;
    if (timeoutMs > 0) lowerMs = timeoutMs;

    int still = 0; // samples in a row with the lift not moving
    uint32_t start = pros::millis();
    while (pros::millis() - start < lowerMs) {
        target = std::max(targetHeight, target - speed * sampleMs / 1000.0);
        liftTarget = target;
        pros::delay(sampleMs);

        double angle = liftAngle();
        still = std::abs(angle - lastAngle) < stallDeltaDeg ? still + 1 : 0;
        lastAngle = angle;

        if (angle <= targetHeight + homeTolDeg) break;            // got there with nothing in the way
        if (still >= 1 && angle - target > stallErrorDeg) break;  // pushing down and not moving
        if (still >= 3 && target <= targetHeight) break;          // ramp finished and not moving
    }
    liftTarget = liftAngle(); // stop pushing into the goal
    printf("dynamicRelease: lowered for %lu ms, lift at %.1f deg\n",
           (unsigned long)(pros::millis() - start), liftAngle());

    // 2. let go of the pin
    claw.move(127);
    pros::delay(clawOpenMs);

    // 3. send the lift the rest of the way and give it a moment to get there
    liftTarget = targetHeight;
    start = pros::millis();
    while (liftAngle() > targetHeight + homeTolDeg && pros::millis() - start < homeTimeoutMs) pros::delay(10);
}
