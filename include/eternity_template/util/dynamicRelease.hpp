#pragma once

// Blocking release for auton: lowers the lift toward targetHeight (lift degrees,
// same units as liftTarget) at speed (degrees per second) until it meets
// resistance or gets there, opens the claw, then runs the lift to targetHeight
// and returns.
//   dynamicRelease(0, 40);  // lower to 0 at 40 deg/sec
void dynamicRelease(double targetHeight, double speed);
