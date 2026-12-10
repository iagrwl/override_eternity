#pragma once

// blocking. lowers the lift to targetHeight (lift degrees) at speed (degrees per second),
// lets go of the pin when it lands on the goal, then finishes lowering.
//   dynamicRelease(10, 30);  // lower to 10 at 30 deg/sec
void dynamicRelease(double targetHeight, double speed);
