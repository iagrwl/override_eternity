#include "main.h"

// advanced skills route
//
//   1. pin 1      drive to the goal at (-48, -24) and drop the first pin
//   2. loaders    five trips: grab a pin at the loader, stack it on that same goal.
//                 every trip is the same steps, only the lift height changes (20, 40, 53, 74, 94)
//
// claw.move(-127) = intake, claw.move(127) = let go
// a move ending in "false" finishes before the next line runs. without it the next line runs right away

void advancedSkills() {
    // ================================================================ SETUP
    // starts facing east (90): right side faces the bottom wall, back faces the left wall
    toggleColor.set_led_pwm(90);
    toggleUntil("red");
    chassis.setPose(-61.5, 0, 90);
    // y from the left + right sensors together, x from the back sensor.
    // if a reading looks wrong the placed value is kept
    if (!resetPosBetweenSides()) printf("two-sided y reset rejected, keeping y = 0\n");
    if (!resetPos("back")) printf("back sensor reset failed, keeping x = -61.5\n");
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
    liftPidOn = true;
    printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n",
           chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);


    // ================================================================ PIN 1
    // drive to the goal
    claw.move(-127);
    liftTarget = 10;
    chassis.moveToPoint(-58, 0, 700);
    // full power for 12 in, then slows down to a crawl by 23 in
    chassis.moveToPoseCurve(-47, -24, 180, 1200, {.lead = 0.48, .minSpeed = 20},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);
    chassis.turnToHeading(-180, 300, {}, false);

    // fix x off the left wall
    pros::delay(200);
    if (!resetPos("right")) return;

    // drop
    liftTarget = 0;
    pros::delay(800);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);

    // back off the goal
    chassis.moveToPoint(-48, -4, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);


    // ================================================================ DRIVE TO THE LOADER
    chassis.turnToHeading(205, 500);
    chassis.moveToPoint(-56, -13, 1000, {.maxSpeed=70,.earlyExitRange = 4});
    chassis.turnToHeading(183, 500, {.maxSpeed=70,.earlyExitRange = 2});
    chassis.moveToPoint(-57, -36, 1000, {.maxSpeed=50,.earlyExitRange = 4});
    if (!resetPos("right")) return;
    chassis.moveToPoint(-56, -57, 1500, {.maxSpeed=70});


    //L1
    // face the loader
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    claw.move(-127);
    if (!resetPos("left")) return;
    if (!resetPos("front")) return;
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out and line up below the goal
    chassis.moveToPoint(-52, -52, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
    liftTarget = 20;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 500, {.maxSpeed = 80}, false);
    
    if (!resetPos("left")) return; // fix x off the left wall
    
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));
    pros::delay(700);
    dynamicRelease(5, 20);
    
    pros::delay(25);
    claw.move(127);

    
    //L2
    // face the loader
    chassis.moveToPoint(-46, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    claw.move(-127);
    if (!resetPos("left")) return;
    if (!resetPos("front")) return;
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out and line up below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
    liftTarget = 50;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 500, {.maxSpeed = 80}, false);
    
    if (!resetPos("left")) return; // fix x off the left wall
    
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));
    pros::delay(700);
    dynamicRelease(20, 20);
    
    pros::delay(25);
    claw.move(127);


    //L3
    // face the loader
    chassis.moveToPoint(-46, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    claw.move(-127);
    if (!resetPos("left")) return;
    if (!resetPos("front")) return;
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out and line up below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
    liftTarget = 60;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 500, {.maxSpeed = 80}, false);
    
    if (!resetPos("left")) return; // fix x off the left wall
    
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));
    pros::delay(700);
    dynamicRelease(50, 20);
    
    pros::delay(25);
    claw.move(127);

    //L4
    // face the loader
    chassis.moveToPoint(-46, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    claw.move(-127);
    if (!resetPos("left")) return;
    if (!resetPos("front")) return;
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out and line up below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
    liftTarget = 75;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 500, {.maxSpeed = 80}, false);
    
    if (!resetPos("left")) return; // fix x off the left wall
    
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));
    pros::delay(700);
    dynamicRelease(60, 20);
    
    pros::delay(25);
    claw.move(127);

    //L5
    // face the loader
    chassis.moveToPoint(-46, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    claw.move(-127);
    if (!resetPos("left")) return;
    if (!resetPos("front")) return;
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);

    // back out and line up below the goal
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    chassis.turnToHeading(0, 500, {.maxSpeed = 80}, false);
    liftTarget = 90;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 500, {.maxSpeed = 80}, false);
    
    if (!resetPos("left")) return; // fix x off the left wall
    
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));
    pros::delay(700);
    dynamicRelease(80, 20);
    
    pros::delay(25);
    claw.move(127);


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
