#include "main.h"

void three_pin_C(bool isRed) {

    // toggleColor.set_led_pwm(90);
    // toggleUntil(isRed ? "red" : "blue");

    chassis.setPose(-61.5, 0, 90);
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
    liftPidOn = true;
    printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n",
           chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);

    // pin 1: drive to the goal and drop
    claw.move(-127);
    liftTarget = 10;
    chassis.moveToPoint(-58, 0, 700);
    chassis.moveToPoseCurve(-48, -24, 180, 1200, {.lead = 0.48, .minSpeed = 50},
                            speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);
    // chassis.turnToHeading(-180, 300, {}, false);
    pros::delay(100);
    liftTarget = 0;
    pros::delay(400);
    claw.move(127);
    printf("right dist: %d mm (%.2f in)\n", (int)rightDistance.get(), rightDistance.get() / 25.4);
    pros::delay(500);
    chassis.moveToPoint(-48, -4, 750, {.forwards = false, .maxSpeed = 80, .minSpeed = 40}, false);
    
    // pickup
    chassis.turnToPoint(-24,-24,500,{.maxSpeed=80},false);
    
//     chassis.moveToPose(-29, -19, 135, 1200, {.maxSpeed = 60, .minSpeed = 30}, false);
    claw.move(-127);
    chassis.moveToPose(-24,-24,135, 1800,{}, false);
    std::cout << "x: " << chassis.getPose().x
              << " y: " << chassis.getPose().y
              << " theta: " << chassis.getPose().theta
              << std::endl;

    liftTarget = 20;
    // pros::delay(400);
    chassis.turnToHeading(265,750,{.maxSpeed=80},false);
    //drop off
    chassis.moveToPoint(-43,-24,1100,{.maxSpeed = 70},false);
    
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


    // toggleColor.set_led_pwm(90);
    // toggleUntil(isRed ? "red" : "blue");

   chassis.setBrakeMode(pros::E_MOTOR_BRAKE_HOLD);
   liftPidOn = true;

   chassis.setPose(0, -61.5, 0);
   
   printf("starting pose: x = %.2f, y = %.2f, theta = %.2f\n",
       chassis.getPose().x, chassis.getPose().y, chassis.getPose().theta);
   // pin 1: drive to the goal and drop
   claw.move(-127);
   liftTarget = 10;
   chassis.moveToPoint(0, -58, 700);
   chassis.moveToPoseCurve(-24, -48, 270, 1200, {.lead = 0.48, .minSpeed = 50},
                     speedCurve({{0, 127}, {12, 127}, {23, 17}}), false);

   pros::delay(100);
   liftTarget = 0;
   pros::delay(400);
   claw.move(127);

   // back up and get pin from wall
   chassis.moveToPoint(-2.5, -48, 1500, {.forwards = false});
   claw.move(-127);
   chassis.moveToPoint(-16, -59, 1500, {.maxSpeed = 80});
   chassis.swingToHeading(213, lemlib::DriveSide::LEFT, 800);

   // back up and allign to goal
   chassis.moveToPoint(-3, -48, 1500, {.forwards = false}, false);
   liftTarget = 20;
   chassis.moveToPoint(-24, -48, 1500, {.maxSpeed = 80}, false);

   // score wall pin
   liftTarget = 0;
   // chassis.moveToPoint()
   pros::delay(450);
   claw.move(127);

   // back up and get other wall pin
   chassis.moveToPoint(6.5, -48.5, 1500, {.forwards = false}, false);
   claw.move(-127);
   chassis.turnToPoint(19.5, -62, 700);
   chassis.moveToPoint(19.5, -62, 1500);
   chassis.swingToHeading(145, lemlib::DriveSide::RIGHT, 800);

}
