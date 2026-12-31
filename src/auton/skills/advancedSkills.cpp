#include "main.h"
#include "eternity_template/util/distanceMounts.hpp"



// lift angles for each loader trip: Height = carry height, Drop = how low the release goes
static double stack1Height = 25, stack1Drop = 10;
static double stack2Height = 38, stack2Drop = 24;
static double stack3Height = 55, stack3Drop = 35;
static double stack4Height = 67, stack4Drop = 50;
static double stack5Height = 94, stack5Drop = 75;

// front sensor reset at the loader. a reading over 3 in off trip 1's is replaced with trip 1's
static bool haveRef = false;
static double refJump = 0;

static void safeFrontReset() {
    lemlib::Pose before = chassis.getPose();
    bool ok = resetPos("front");
    double jump = chassis.getPose().x - before.x;
    if (!haveRef) {
        haveRef = ok;
        refJump = jump;
    } else if (!ok || jump < refJump - 3) {
        printf("safeFrontReset: bad reading (%.2f, trip 1 was %.2f), using trip 1's\n", jump, refJump);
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
    // ---------------------------------------------------------------- setup
    // robot starts facing east (90), so its right side faces the bottom wall
    float centerToWall = rightDistance.get() / 25.4 + distanceMounts::sideOutward;
    float startY = -71 + centerToWall;


    chassis.setPose(-60.5, startY, 90);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n", chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
    liftPidOn = true;
    
    // ---------------------------------------------------------------- pin 1 entry
    //claw.move(-127);
    
    liftTarget = 10;
    chassis.moveToPose(-48, -24, 180, 1500, {.lead = 0.4, .minSpeed = 50}, false);
    chassis.turnToHeading(-180, 300, {}, false);

    
    

    // ---------------------------------------------------------------- pin 1 drop
    liftTarget = -50;
    pros::delay(200);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);

    // ---------------------------------------------------------------- pin 2 pickup
    chassis.moveToPoint(-46, -10, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    claw.move(-127);
    chassis.turnToHeading(120, 600, {.maxSpeed = 80}, false);
    
    chassis.moveToPose(-23,-24,120, 1200, {.maxSpeed = 40}, false);
    liftTarget = 20;

    // ---------------------------------------------------------------- pin 2 drop
    chassis.turnToHeading(255,500);
    chassis.moveToPoint(-48, -24, 1100, {.maxSpeed=60}, false);
    
    liftTarget = 0;
    pros::delay(450);
    claw.move(127);

    // ---------------------------------------------------------------- pin 3 pickup
    chassis.moveToPoint(-24,-24,700,{.forwards=false}, false);
    liftTarget=-10;
    claw.move(-127);
    chassis.turnToHeading(220,300);
    chassis.moveToPose(-48,-48,225,2000,{.lead = 0.4,.maxSpeed=65,.minSpeed=50},false);
    liftTarget = 43;
    pros::delay(500);


    
    // ---------------------------------------------------------------- pin 3 drop
    chassis.turnToPoint(-48, -22, 350, {.maxSpeed = 80}, false);
    chassis.moveToPoint(-48, -22, 1200, {.maxSpeed = 45}, false);
    pros::delay(200);
    liftTarget = 25;
    pros::delay(500);
    claw.move(127);

    chassis.moveToPoint(-48,-40,1200,{.forwards=false},false);
    chassis.turnToHeading(315,400);
    claw.move(-127);
    liftTarget=0;
    chassis.moveToPose(-72,-26,-90,1600,{.maxSpeed=70},false);
    pros::delay(150);
    chassis.moveToPose(-48,-43,0,1200,{.forwards=false,.lead=0.3});
    liftTarget=55;
    chassis.moveToPoint(-48, -22, 1200, {.maxSpeed = 45}, false);
    liftTarget=44;
    pros::delay(300);
    claw.move(127);

    chassis.moveToPoint(-48,-56,1700,{.forwards=false,.maxSpeed=80});
    pros::delay(300);
    claw.move(-127);
    liftTarget=-15;
    chassis.turnToHeading(-90,600);
    pros::delay(150);
    // chassis.moveToPoint(-65,-56,1500,{.maxSpeed=60});


//     //LOADER1
//     chassis.moveToPoint(-46, -48, 1200, {.forwards = false, .minSpeed = 40, .earlyExitRange =2});
//     liftTarget = 0;
//     chassis.turnToHeading(270, 750,{},false);
//     claw.move(-127);

//     pros::delay(200);
//     float yFromWall = -71 + (leftDistance.get() / 25.4 + distanceMounts::sideOutward);
//     printf("wall reset: left dist %d mm -> y = %.2f (odom had %.2f)\n", (int)leftDistance.get(), yFromWall, chassis.getPose().y);
//     chassis.setPose(chassis.getPose().x, yFromWall, chassis.getPose().theta);

//     chassis.moveToPoint(-59, -60, 1000, {}, false);
//     pros::delay(500);
//     chassis.moveToPoint(-45,-60,750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
//     chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
//     // reset x using the left dist sensor: facing 0 the left side faces the left wall (valid until loader 3)
//     chassis.moveToPoint(-48,-48,750);
//     chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
//     pros::delay(200);
//     float xFromLeftWall = -71 + (leftDistance.get() / 25.4 + distanceMounts::sideOutward);
//     printf("wall reset: left dist %d mm -> x = %.2f (odom had %.2f)\n", (int)leftDistance.get(), xFromLeftWall, chassis.getPose().x);
//     chassis.setPose(xFromLeftWall, chassis.getPose().y, chassis.getPose().theta);
//     liftTarget = 60;
//     pros::delay(500);
//     chassis.moveToPoint(-48,-23,2000, {.maxSpeed = 50}, false);
//     liftTarget=30;
//     pros::delay(200);
//     claw.move(127);
//     pros::delay(500);
    

//     //LOADER2
//     chassis.moveToPoint(-46, -50, 1200, {.forwards = false, .minSpeed = 40, .earlyExitRange = 2});
//     liftTarget = 0;
//     chassis.turnToHeading(270, 750,{},false);
//     claw.move(-127);

//     pros::delay(200);
//     float yFromWall2 = -71 + (leftDistance.get() / 25.4 + distanceMounts::sideOutward);
//     printf("wall reset: left dist %d mm -> y = %.2f (odom had %.2f)\n", (int)leftDistance.get(), yFromWall2, chassis.getPose().y);
//     chassis.setPose(chassis.getPose().x, yFromWall2, chassis.getPose().theta);

//     chassis.moveToPoint(-60, -60, 1000, {}, false);
//     pros::delay(500);
//     chassis.moveToPoint(-44,-60,750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
//     chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
//     // reset x using the left dist sensor: facing 0 the left side faces the left wall (valid until loader 3)
//     chassis.moveToPoint(-48,-48,1200,{},false);
//     chassis.turnToHeading(0, 750, {.maxSpeed = 80}, false);
//     pros::delay(200);
//     float xFromLeftWall2 = -71 + (leftDistance.get() / 25.4 + distanceMounts::sideOutward);
//     printf("wall reset: left dist %d mm -> x = %.2f (odom had %.2f)\n", (int)leftDistance.get(), xFromLeftWall2, chassis.getPose().x);
//     chassis.setPose(xFromLeftWall2, chassis.getPose().y, chassis.getPose().theta);
//     liftTarget = 78;
//     pros::delay(500);
//     chassis.moveToPoint(-48,-23,2000, {.maxSpeed = 50}, false);
//     liftTarget = 50;
//     pros::delay(200);
//     claw.move(127);
//     pros::delay(500);
    

//     //LOADER4
//     chassis.moveToPoint(-46, -50, 1200, {.forwards = false, .minSpeed = 40, .earlyExitRange = 3});
//     pros::delay(200);
//     liftTarget = 0;
//     chassis.turnToHeading(270, 750,{},false);
//     claw.move(-127);

//     pros::delay(200);
//     float yFromWall4 = -71 + (leftDistance.get() / 25.4 + distanceMounts::sideOutward);
//     printf("wall reset: left dist %d mm -> y = %.2f (odom had %.2f)\n", (int)leftDistance.get(), yFromWall4, chassis.getPose().y);
//     chassis.setPose(chassis.getPose().x, yFromWall4, chassis.getPose().theta);

//     chassis.moveToPoint(-60, -60, 1000, {}, false);
//     pros::delay(500);
//     chassis.moveToPoint(-50,-60,750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
//     liftTarget = 30;
//     chassis.turnToHeading(10,1000);
//     chassis.moveToPoint(-24,-12,1500,{.maxSpeed=80,.earlyExitRange=7});
//     chassis.moveToPoint(0,0,1700,{.maxSpeed=80},false);
//     liftTarget = 0;
//     pros::delay(900);
//     claw.move(127);
//     liftTarget = 30;

//     chassis.moveToPoint(-12, -12, 1000, {.forwards = false}, false);

//     liftTarget = 0;
//     // chassis.moveToPoint(-10,0,1000,{.forwards=false,.maxSpeed=80},false);
//     // claw.move(-127);
//     // chassis.moveToPoint(24,24,1300,{.maxSpeed=80},false);
}


