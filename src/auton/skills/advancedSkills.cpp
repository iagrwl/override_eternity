#include "main.h"

// ====================================================================================
// ADVANCED SKILLS ROUTE
// ====================================================================================
//
//   1. setup       load the claw, set the starting pose, fix it with the distance sensors
//   2. pin 1       drive to the goal at (-48, -24) and drop the first pin
//   3. to loader   drive down the left wall to the loader in the bottom-left corner
//   4. trips 1-4   grab a pin at the loader, stack it on that same goal.
//                  every trip is the same steps, only the lift heights below change
//   5. trip 5      grab one more pin and set it down at (-24, -48) instead of stacking
//
// field:    x is left (-) to right (+), y is bottom (-) to top (+), in inches
// headings: 0 = up (+y), 90 = right (+x), 180 = down (-y), 270 = left (-x)
// claw:     claw.move(-127) = intake, claw.move(127) = let go
// lift:     liftTarget is the lift angle in degrees, 0 = all the way down
// waiting:  a move ending in "false" finishes before the next line runs.
//           without it the next line runs right away, while the robot is still moving
// resets:   resetPos("side") reads that side's distance sensor and fixes x or y off the
//           wall it points at. which one depends on where the robot is facing


// ====================================================================================
// TUNING
// ====================================================================================

// lift angles for each loader trip, in lift degrees
//   Height = where the lift carries the pin on the way in to the goal
//   Drop   = how far down the release lowers it before giving up and letting go
static double stack1Height = 25, stack1Drop = 10;
static double stack2Height = 38, stack2Drop = 24;
static double stack3Height = 55, stack3Drop = 35;
static double stack4Height = 67, stack4Drop = 50;
static double stack5Height = 94, stack5Drop = 75; // not used right now: trip 5 doesn't stack


// ====================================================================================
// HELPERS
// ====================================================================================

// front sensor reset at the loader. trip 1 sets the reference. after that, a reset that pulls x
// more than 3 in closer to the wall than trip 1's did (a hand or a pin in the beam), or that
// gets no reading, is replaced with trip 1's shift.
static bool haveRef = false; // has trip 1 saved its shift yet
static double refJump = 0;   // how far trip 1's reset moved x, in inches

static void resetAtLoader() {
    // do the reset and measure how far it moved x
    lemlib::Pose before = chassis.getPose();
    bool ok = resetPos("front");
    double jump = chassis.getPose().x - before.x;

    if (!haveRef) {
        // first good reset: remember its shift
        haveRef = ok;
        refJump = jump;
    } else if (!ok || jump < refJump - 3) {
        // bad reset: undo it and apply trip 1's shift instead
        printf("resetAtLoader: bad reading (%.2f, trip 1 was %.2f), using trip 1's\n", jump, refJump);
        chassis.setPose(before.x + refJump, before.y, before.theta);
    }
}

// slow final move onto the goal, then wait until the robot has stopped (8 in travelled and not
// moving) before the release starts. waits 300 ms at the least and 700 ms at the most.
static void approachGoal() {
    // start the move without waiting for it: power 30 until 10 in away, down to 8 by 5 in away
    lemlib::Pose from = chassis.getPose();
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));

    // check the pose every 40 ms. "still" counts checks in a row that moved under 0.08 in
    lemlib::Pose last = from;
    int still = 0;
    uint32_t start = pros::millis();
    while (pros::millis() - start < 700) {
        pros::delay(40);
        lemlib::Pose now = chassis.getPose();
        still = now.distance(last) < 0.08 ? still + 1 : 0;
        last = now;
        // done once 300 ms have passed, it has sat still for 2 checks, and it has gone 8 in
        if (pros::millis() - start >= 300 && still >= 2 && now.distance(from) >= 8) break;
    }
}


// ====================================================================================
// ROUTE
// ====================================================================================

void advancedSkills() {
    haveRef = false; // forget the loader reference from any earlier run

    // ================================================================ SETUP
    // starts facing east (90): right side faces the bottom wall, back faces the left wall

    // turn on the colour sensor light and spin the toggle until it sees red
    toggleColor.set_led_pwm(90);
    toggleUntil("red");

    // where the robot is placed
    chassis.setPose(-61.5, 0, 90);
    // y from the left + right sensors together, x from the back sensor.
    // if a reading looks wrong the placed value is kept
    if (!resetPosBetweenSides()) printf("two-sided y reset rejected, keeping y = 0\n");
    if (!resetPos("back")) printf("back sensor reset failed, keeping x = -61.5\n");

    // hold the drive in place when stopped, and let the lift follow liftTarget
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
    liftPidOn = true;
    printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n",
           chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);


    // ================================================================ PIN 1
    // drive to the goal with the claw holding the pin and the lift just off the ground
    claw.move(-127);
    liftTarget = 10;
    chassis.moveToPoint(-58, 0, 700);
    // curve in above the goal, ending facing south (180).
    // full power for 12 in, then slows down to a crawl by 23 in
    chassis.moveToPoseCurve(-47, -24, 180, 1200, {.lead = 0.48, .minSpeed = 20},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);
    // square up facing south
    chassis.turnToHeading(-180, 300, {}, false);

    // fix x off the left wall (the right side faces it here)
    pros::delay(200);
    resetPos("right");

    // drop: lower the lift, give it time to get down, then let go
    liftTarget = 0;
    pros::delay(800);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);

    // back off the goal
    chassis.moveToPoint(-48, -4, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);


    // ================================================================ DRIVE TO THE LOADER
    // none of these moves are waited for, so each one starts as soon as the one before ends

    // swing out toward the left wall, clear of the goal
    chassis.turnToHeading(205, 500);
    chassis.moveToPoint(-56, -13, 1000, {.maxSpeed = 70, .earlyExitRange = 4});
    // face south and drive down the wall
    chassis.turnToHeading(183, 500, {.maxSpeed = 70, .earlyExitRange = 2});
    chassis.moveToPoint(-57, -36, 1000, {.maxSpeed = 50, .earlyExitRange = 4});
    // fix x off the left wall. this reads as the drive above starts, not when it ends
    resetPos("right");
    // keep going down to the loader's row
    chassis.moveToPoint(-55, -57, 1500, {.maxSpeed = 70});


    // ================================================================ LOADER TRIP 1
    // face the loader (west) with the lift down and the claw intaking
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    // fix y off the bottom wall (left side) and x off the left wall (front)
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60.5, -60, 1000, {}, false);

    // back straight out of the loader, then back out to below the goal
    chassis.moveToPoint(-57, -60, 400, {.forwards = false}, false);
    chassis.moveToPoint(-52, -53, 800, {.forwards = false, .maxSpeed = 90, .minSpeed = 40}, false);
    // face the goal (north), always turning clockwise
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    // raise the pin to this trip's height and drive up under the goal
    liftTarget = stack1Height;
    chassis.moveToPoint(-49, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-3, 300, {.maxSpeed = 80}, false);

    // fix x off the left wall (left side faces it here)
    resetPos("left");

    // creep onto the goal, lower the pin onto the stack and let go
    approachGoal();
    dynamicRelease(stack1Drop, 30);

    // keep the claw open while backing away
    pros::delay(25);
    claw.move(127);


    // ================================================================ LOADER TRIP 2
    // back away from the goal down to the loader's row, lowering the lift on the way
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    // face the loader (west) with the claw intaking
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    // fix y off the bottom wall (left side) and x off the left wall (front)
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out to below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal (north), always turning clockwise
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    // raise the pin to this trip's height and drive up under the goal
    liftTarget = stack2Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);

    // fix x off the left wall (left side faces it here)
    resetPos("left");

    // creep onto the goal, lower the pin onto the stack and let go
    approachGoal();
    dynamicRelease(stack2Drop, 30);

    // keep the claw open while backing away
    pros::delay(25);
    claw.move(127);


    // ================================================================ LOADER TRIP 3
    // back away from the goal down to the loader's row, lowering the lift on the way
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    // face the loader (west) with the claw intaking
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    // fix y off the bottom wall (left side) and x off the left wall (front)
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out to below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal (north), always turning clockwise
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    // raise the pin to this trip's height and drive up under the goal
    liftTarget = stack3Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);

    // fix x off the left wall (left side faces it here)
    resetPos("left");

    // creep onto the goal, lower the pin onto the stack and let go
    approachGoal();
    dynamicRelease(stack3Drop, 30);

    // keep the claw open while backing away
    pros::delay(25);
    claw.move(127);


    // ================================================================ LOADER TRIP 4
    // back away from the goal down to the loader's row, lowering the lift on the way
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    // face the loader (west) with the claw intaking
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    // fix y off the bottom wall (left side) and x off the left wall (front)
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out to below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal (north), always turning clockwise
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    // raise the pin to this trip's height and drive up under the goal
    liftTarget = stack4Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);

    // fix x off the left wall (left side faces it here)
    resetPos("left");

    // creep onto the goal, lower the pin onto the stack and let go
    approachGoal();
    dynamicRelease(stack4Drop, 30);

    // keep the claw open while backing away
    pros::delay(25);
    claw.move(127);


    // ================================================================ LOADER TRIP 5
    // same grab as the other trips, but the pin is set down at (-24, -48) instead of stacked

    // back away from the goal down to the loader's row, lowering the lift on the way
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    // face the loader (west) with the claw intaking
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    // fix y off the bottom wall (left side) and x off the left wall (front)
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out of the loader
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face east and carry the pin just off the ground to (-24, -48)
    chassis.turnToHeading(90, 1000, {.maxSpeed = 80}, false);
    liftTarget = 15;
    chassis.moveToPoint(-24, -48, 1500, {.maxSpeed = 60}, false);
    // set it down: lower the lift, give it time to get down, then let go
    liftTarget = 0;
    pros::delay(750);
    claw.move(127);


    // ================================================================ OLD CODE, NOT RUN
    // kept for reference. everything below is commented out

    // old trip 4: take the pin to the middle of the field instead of the stack
    // //LOADER4
    // chassis.moveToPoint(-48, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    // liftTarget = 0;
    // chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    // claw.move(-127);
    // if (!resetPos("left")) return;
    // if (!resetPos("front")) return;
    // // grab the pin
    // chassis.moveToPoint(-61, -60, 1000, {}, false);
    // chassis.moveToPoint(-50,-60,750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // liftTarget = 30;
    // chassis.turnToHeading(10,1000);
    // chassis.moveToPoint(-24,-7,1500,{.maxSpeed=80,.earlyExitRange=7});
    // chassis.moveToPose(0,0,90,2500,{.lead=0.7,.maxSpeed=80},false);
    // if (!resetPos("left")) return;
    // liftTarget = 0;
    // pros::delay(1300);
    // claw.move(127);
    // liftTarget = 30;

    // chassis.moveToPoint(-20, 0 ,1000, {.forwards = false}, false);
    // chassis.turnToPoint(0,24,600);
    // claw.move(-127);
    // liftTarget = 0;

    //EXPERIMENTAL

    // chassis.moveToPose(23,23,70,3000,{.lead=0.6});
    // pros::delay(500);
    // chassis.turnToPoint(0,0,750);
    // chassis.moveToPoint(12,12,1200);
    // liftTarget = 50;
    // chassis.moveToPoint(0,0,1000,{.maxSpeed=60});
    // liftTarget=0;
    // claw.move(127);

    // chassis.moveToPoint(-10,0,1000,{.forwards=false,.maxSpeed=80},false);
    // claw.move(-127);
    // chassis.moveToPoint(24,24,1300,{.maxSpeed=80},false);
}
