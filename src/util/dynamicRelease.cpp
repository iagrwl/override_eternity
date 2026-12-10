#include "main.h"

// blocking. lowers the lift to targetHeight (lift degrees) at speed (degrees per second),
// lets go of the pin when it lands on the goal, then finishes lowering.
//   dynamicRelease(10, 30);  // lower to 10 at 30 deg/sec
void dynamicRelease(double targetHeight, double speed) {
    double target = liftAngle(), angle = target;
    int still = 0; // checks in a row with the lift not moving
    liftPidOn = true;

    // lower until within 2 deg of targetHeight, or not moving for 150 ms (3 checks x 50 ms)
    while (angle > targetHeight + 2 && still < 3) {
        target = std::max(targetHeight, target - speed * 0.05);
        liftTarget = target;
        pros::delay(50);
        double now = liftAngle();
        still = std::abs(now - angle) < 0.5 ? still + 1 : 0;
        angle = now;
    }
    liftTarget = angle; // stop pushing on the goal
    printf("dynamicRelease: let go at %.1f deg\n", angle);

    // open the claw, then lower the rest of the way (waits up to 400 ms)
    claw.move(127);
    pros::delay(300);
    liftTarget = targetHeight;
    for (int i = 0; i < 40 && liftAngle() > targetHeight + 2; i++) pros::delay(10);
}
