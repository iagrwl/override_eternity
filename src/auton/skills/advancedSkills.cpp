#include "main.h"

// advanced skills route
// claw.move(-127) = intake, claw.move(127) = let go
// a move ending in "false" finishes before the next line runs

// lift angles for each loader trip: Height = carry height, Drop = how low the release goes
static double stack1Height = 25, stack1Drop = 10;
static double stack2Height = 38, stack2Drop = 24;
static double stack3Height = 55, stack3Drop = 35;
static double stack4Height = 67, stack4Drop = 50;
static double stack5Height = 94, stack5Drop = 75;

// front sensor reset at the loader. a reading over 3 in off trip 1's is replaced with trip 1's
static bool haveRef = false;
static double refJump = 0;

static void resetAtLoader() {
    lemlib::Pose before = chassis.getPose();
    bool ok = resetPos("front");
    double jump = chassis.getPose().x - before.x;
    if (!haveRef) {
        haveRef = ok;
        refJump = jump;
    } else if (!ok || jump < refJump - 3) {
        printf("resetAtLoader: bad reading (%.2f, trip 1 was %.2f), using trip 1's\n", jump, refJump);
        chassis.setPose(before.x + refJump, before.y, before.theta);
    }
}

// slow move onto the goal, then wait (300 to 700 ms) until the robot has stopped
static void approachGoal() {
    lemlib::Pose from = chassis.getPose();
    chassis.moveToPointCurve(-48, -24, 1400, {}, endCurve({{10, 30}, {5, 8}}));

    lemlib::Pose last = from;
    int still = 0;
    uint32_t start = pros::millis();
    while (pros::millis() - start < 700) {
        pros::delay(40);
        lemlib::Pose now = chassis.getPose();
        still = now.distance(last) < 0.08 ? still + 1 : 0;
        last = now;
        if (pros::millis() - start >= 300 && still >= 2 && now.distance(from) >= 8) break;
    }
}

void advancedSkills() {
    haveRef = false;

    // setup: starts facing east (90)
    toggleColor.set_led_pwm(90);
    toggleUntil("red");
    chassis.setPose(-61.5, 0, 90);
    if (!resetPosBetweenSides()) printf("two-sided y reset rejected, keeping y = 0\n");
    if (!resetPos("back")) printf("back sensor reset failed, keeping x = -61.5\n");
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
    liftPidOn = true;
    printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n",
           chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);

    // pin 1: drive to the goal and drop
    claw.move(-127);
    liftTarget = 10;
    chassis.moveToPoint(-58, 0, 700);
    chassis.moveToPoseCurve(-47, -24, 180, 1200, {.lead = 0.48, .minSpeed = 20},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);
    chassis.turnToHeading(-180, 300, {}, false);
    pros::delay(200);
    resetPos("right");
    liftTarget = 0;
    pros::delay(800);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);
    chassis.moveToPoint(-48, -4, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);

    // drive to the loader
    chassis.turnToHeading(205, 500);
    chassis.moveToPoint(-56, -13, 1000, {.maxSpeed = 70, .earlyExitRange = 4});
    chassis.turnToHeading(183, 500, {.maxSpeed = 70, .earlyExitRange = 2});
    chassis.moveToPoint(-57, -36, 1000, {.maxSpeed = 50, .earlyExitRange = 4});
    resetPos("right");
    chassis.moveToPoint(-55, -57, 1500, {.maxSpeed = 70});

    // loader trip 1
    // face the loader
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60.5, -60, 1000, {}, false);
    // back out
    chassis.moveToPoint(-57, -60, 400, {.forwards = false}, false);
    chassis.moveToPoint(-52, -53, 800, {.forwards = false, .maxSpeed = 90, .minSpeed = 40}, false);
    // face the goal and drive under it
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    liftTarget = stack1Height;
    chassis.moveToPoint(-49, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-3, 300, {.maxSpeed = 80}, false);
    resetPos("left");
    // stack it
    approachGoal();
    dynamicRelease(stack1Drop, 30);
    pros::delay(25);
    claw.move(127);

    // loader trip 2
    // back to the loader
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);
    // back out
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal and drive under it
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    liftTarget = stack2Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);
    resetPos("left");
    // stack it
    approachGoal();
    dynamicRelease(stack2Drop, 30);
    pros::delay(25);
    claw.move(127);

    // loader trip 3
    // back to the loader
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);
    // back out
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal and drive under it
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    liftTarget = stack3Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);
    resetPos("left");
    // stack it
    approachGoal();
    dynamicRelease(stack3Drop, 30);
    pros::delay(25);
    claw.move(127);

    // loader trip 4
    // back to the loader
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);
    // back out
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // face the goal and drive under it
    chassis.turnToHeading(0, 750, {.direction = lemlib::AngularDirection::CW_CLOCKWISE, .maxSpeed = 80}, false);
    liftTarget = stack4Height;
    chassis.moveToPoint(-48, -40, 1000, {.maxSpeed = 70}, false);
    chassis.turnToHeading(-5, 300, {.maxSpeed = 80}, false);
    resetPos("left");
    // stack it
    approachGoal();
    dynamicRelease(stack4Drop, 30);
    pros::delay(25);
    claw.move(127);

    // loader trip 5
    // back to the loader
    chassis.moveToPoint(-46, -57, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    liftTarget = 0;
    chassis.turnToHeading(270, 750, {.maxSpeed = 70}, false);
    claw.move(-127);
    resetPos("left");
    resetAtLoader();
    // grab the pin
    chassis.moveToPoint(-60, -60, 1000, {}, false);
    // back out
    chassis.moveToPoint(-52, -58, 800, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    // carry it east and set it down
    chassis.turnToHeading(90, 1000, {.maxSpeed = 80}, false);
    liftTarget = 15;
    chassis.moveToPoint(-24, -48, 1500, {.maxSpeed = 60}, false);
    liftTarget = 0;
    pros::delay(750);
    claw.move(127);

    // old code, not run
    // chassis.moveToPoint(-48, -60, 1200, {.forwards = false, .maxSpeed = 70, .earlyExitRange = 2});
    // liftTarget = 0;
    // chassis.turnToHeading(270, 750, {.maxSpeed=50}, false);
    // claw.move(-127);
    // if (!resetPos("left")) return;
    // if (!resetPos("front")) return;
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
