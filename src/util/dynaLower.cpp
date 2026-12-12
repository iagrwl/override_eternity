#include "main.h"

// blocking. moves the lift to targetHeight (deg) at speed (deg/sec)
void dynaLower(double targetHeight, double speed) {
    liftPidOn = true;
    double step = speed * 0.02; // deg per 20 ms loop
    double target = liftAngle();
    while (std::abs(targetHeight - target) > step) {
        target += targetHeight > target ? step : -step;
        liftTarget = target;
        pros::delay(20);
    }
    liftTarget = targetHeight;
}
