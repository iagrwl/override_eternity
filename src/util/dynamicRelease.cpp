#include "main.h"

// tune these on the robot
static const uint32_t sampleMs             = 50;
static const double   stallDeltaDeg        = 0.5;   // lift must move less than this per sample to count as stalled
static const double   stallErrorDeg        = 10.0;  // target must be this far below the lift before a stall counts
                                                    // (kG feedforward cancels the first ~5 deg of error, so the
                                                    //  PID is not really pushing down until the error is bigger)
static const uint32_t lowerTimeoutSlackMs  = 1000;  // extra time allowed on top of how long the ramp should take
static const uint32_t clawOpenMs           = 300;   // time for the claw to open before the lift drops away
static const double   liftHomeToleranceDeg = 3.0;
static const uint32_t liftHomeTimeoutMs    = 1500;

// Blocking. Ramps the lift PID target down toward targetHeight (lift degrees,
// same units as liftTarget) at speed (degrees per second) until the lift stops
// following it (pin is resting on the goal) or it gets there, opens the claw,
// then sends the lift the rest of the way to targetHeight under PID and returns
// once it arrives. The lift PID task does all the driving.
//   dynamicRelease(0, 40);  // lower to 0 at 40 deg/sec
void dynamicRelease(double targetHeight, double speed) {
    if (speed <= 0) speed = 1; // a zero/negative speed would never lower
    const double stepDeg = speed * sampleMs / 1000.0;

    // 1. start the PID from where the lift is now and walk the target down
    double target = liftAngle();
    liftTarget = target;
    liftPidOn = true;

    // long enough to finish the ramp at this speed, plus some slack
    const double travelDeg = std::max(0.0, target - targetHeight);
    const uint32_t lowerTimeoutMs = (uint32_t)(travelDeg / speed * 1000.0) + lowerTimeoutSlackMs;

    double lastAngle = liftAngle();
    bool stalled = false;
    uint32_t start = pros::millis();
    while (pros::millis() - start < lowerTimeoutMs) {
        target = std::max(targetHeight, target - stepDeg);
        liftTarget = target;
        pros::delay(sampleMs);

        double angle = liftAngle();
        bool pidPushing = (angle - target) > stallErrorDeg;
        if (pidPushing && std::abs(angle - lastAngle) < stallDeltaDeg) {
            stalled = true;
            break;
        }
        if (angle <= targetHeight + liftHomeToleranceDeg) break; // reached targetHeight without meeting anything
        lastAngle = angle;
    }

    // stop pushing into the goal: hold right where it stalled
    liftTarget = liftAngle();
    printf("dynamicRelease: %s after %lu ms at lift %.1f deg (target was %.1f)\n",
           stalled ? "stalled" : "no stall", (unsigned long)(pros::millis() - start), liftAngle(), target);

    // 2. let go of the pin
    claw.move(127);
    pros::delay(clawOpenMs);

    // 3. send the lift the rest of the way to targetHeight and wait for it
    liftTarget = targetHeight;
    start = pros::millis();
    while (liftAngle() > targetHeight + liftHomeToleranceDeg && pros::millis() - start < liftHomeTimeoutMs) {
        pros::delay(10);
    }
}
