#include "main.h"

// inches from robot center to each side distance sensor, both measured.
static const float LEFT_SENSOR_OFFSET = 5.5;
static const float RIGHT_SENSOR_OFFSET = 5.5;

void three_pin_C(bool isRed) {

    toggleColor.set_led_pwm(90);
    toggleUntil(isRed ? "red" : "blue");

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
    chassis.moveToPoseCurve(-47, -24, 180, 1200, {.lead = 0.48, .minSpeed = 50},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);
    // chassis.turnToHeading(-180, 300, {}, false);
    pros::delay(100);
    resetPos("right");
    liftTarget = 0;
    pros::delay(400);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);
    chassis.moveToPoint(-48, -4, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    
    // pickup
    chassis.turnToPoint(-24,-23,500,{.maxSpeed=80},false);
    claw.move(-127);
    chassis.moveToPoint(-24,-23,1800,{.maxSpeed=40}, false);
    std::cout << "x: " << chassis.getPose().x
              << " y: " << chassis.getPose().y
              << " theta: " << chassis.getPose().theta
              << std::endl;

    liftTarget = 20;
    // pros::delay(400);
    chassis.turnToHeading(265,750,{.maxSpeed=80},false);
    //drop off
    chassis.moveToPoint(-43,-24,1100,{.maxSpeed = 70},false);
    
    double wallDistLeft = leftDistance.get_distance() / 25.4; 
    double wallDistFront = frontDistance.get_distance() / 25.4;

    double heading = chassis.getPose(true).theta;
    double theta = fabs(3 * M_PI / 2.0 - heading);
    double offsetY = 4.6 * sin(heading) + 2 * cos(heading); // 4.6 is left-right distance from center, 2.0 is front back distance from center
    double offsetX = 4 * sin(heading) + 4.25 * cos(heading);

    const bool useFront = wallDistFront > 20 && wallDistFront < 36;
    const bool useLeft = wallDistLeft > 40 && wallDistLeft < 65;
    const auto pose = chassis.getPose();
    if (useFront || useLeft) {
        routeLog::applyReset(useFront ? -71 + wallDistFront * cos(theta) - offsetX : pose.x,
                             useLeft ? -71 + wallDistLeft * cos(theta) - offsetY : pose.y,
                             pose.theta, (useFront ? routeLog::Front : 0u) | (useLeft ? routeLog::Left : 0u));
    } else {
        chassis.setPose(pose.x, pose.y, pose.theta);
    }

    std::cout << "heading: " << chassis.getPose().theta << " newY: " << chassis.getPose().y 
    << " theta: " << theta << 
    " offsetY: " << offsetY << std::endl;

    std::cout << "heading: " << chassis.getPose().theta << " newX: " << chassis.getPose().x 
    << " theta: " << theta << 
    " offsetX: " << offsetX << " walldist: " << wallDistFront << std::endl;

    liftTarget = 0;
    // chassis.moveToPoint()
    pros::delay(450);
    claw.move(127);

    chassis.moveToPoint(-24,-22,1000,{.forwards=false}, false);
    claw.move(-127);
    chassis.turnToHeading(220,500);
    chassis.moveToPose(-51,-51,220,3000,{.lead = 0.4, .maxSpeed = 45, .minSpeed = 20},false);
    
    std::cout << "x: " << chassis.getPose().x
              << " y: " << chassis.getPose().y
              << " theta: " << chassis.getPose().theta
              << std::endl;
    
    liftTarget = 40;

    chassis.turnToPoint(-48,-24,800,{.maxSpeed=80},false);
    chassis.moveToPoint(-48,-24,1200,{.earlyExitRange = 3},false);
    liftTarget = 0;
    pros::delay(300);
    claw.move(127);
    // pros::delay(100);
    // chassis.moveToPoint(-46,-50,1200,{.forwards=false, .minSpeed = 40, .earlyExitRange = 5});
    // liftTarget = 0;
    // chassis.turnToHeading(270,750);
}

void three_pin_F(bool isRed) {


    toggleColor.set_led_pwm(90);
    toggleUntil(isRed ? "red" : "blue");

    chassis.setPose(0, -61.5, 0);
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
    chassis.moveToPoseCurve(-47, -24, 180, 1200, {.lead = 0.48, .minSpeed = 50},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);

}
