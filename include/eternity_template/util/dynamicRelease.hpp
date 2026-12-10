#pragma once

// Blocking release for auton: lowers the lift toward targetHeight (lift degrees,
// same units as liftTarget) at speed (degrees per second) until it meets
// resistance or gets there, opens the claw, then runs the lift to targetHeight
// and returns.
// timeoutMs is the longest the lowering may take before it lets go anyway.
// leave it off to use the ramp time plus 1 second.
//   dynamicRelease(0, 40);       // lower to 0 at 40 deg/sec
//   dynamicRelease(0, 40, 800);  // same, but let go after 800 ms at the latest
void dynamicRelease(double targetHeight, double speed, int timeoutMs = 0);
