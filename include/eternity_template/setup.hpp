#pragma once

#include "api.h"
#include "lemlib/api.hpp"
#include "eternity_template/ui/ui.hpp"
#include "eternity_template/util/curveChassis.hpp"

// brain LOG page (console.printf / clear / focus)
extern ui::Console console;

// controller
inline pros::Controller controller(pros::E_CONTROLLER_MASTER);

// drivetrain (negative port = reversed). new bot: directions not checked yet
inline pros::MotorGroup left_dt({-8, -9, -10}, pros::MotorGearset::blue);
inline pros::MotorGroup right_dt({1, 2, 3}, pros::MotorGearset::blue);

inline lemlib::Drivetrain drivetrain(&left_dt,
                                     &right_dt,
                                     11,    // track width
                                     2.75,  // wheel diameter
                                     450,   // rpm
                                     2);    // horizontal drift: 2 = all omni, 8 = traction middle wheels
                                            // (0 makes moveToPose turn but never drive)

// odom sensors

inline pros::Imu imu(21); 

inline pros::Rotation horizontalEnc(18);
inline pros::Rotation verticalEnc(4);
// ver is 2.75
//horz is 2

inline lemlib::TrackingWheel horizontalTrackingWheel(&horizontalEnc, lemlib::Omniwheel::NEW_2 * 24/25.7, +2.1);
inline lemlib::TrackingWheel verticalTrackingWheel(&verticalEnc, lemlib::Omniwheel::NEW_275, +0.25);


inline lemlib::OdomSensors sensors(&verticalTrackingWheel,   // v1
                                   nullptr,                  // v2
                                   nullptr, // h1
                                   nullptr,                  // h2
                                   &imu);

// lateral pid
inline lemlib::ControllerSettings lateral_controller(20,    // kP
                                                     0.25,  // kI
                                                     110,   // kD
                                                     1,    // anti windup
                                                     0.1,  // small error range, in
                                                     100,  // small error timeout, ms
                                                     0.5,    // large error range, in
                                                     300,  // large error timeout, ms
                                                     0);   // max acceleration (slew)

// angular pid
inline lemlib::ControllerSettings angular_controller(3.25,      // kP
                                                     0,  // kI
                                                     20,    // kD
                                                     0,      // anti windup
                                                     0.5,      // small error range, deg
                                                     100,    // small error timeout, ms
                                                     2,      // large error range, deg
                                                     250,    // large error timeout, ms
                                                     0);     // max acceleration (slew)
// drive curves: https://www.vexforum.com/t/expo-drive-lemlibs-implementation
inline lemlib::ExpoDriveCurve throttle_curve(3, 0, 1.01);
inline lemlib::ExpoDriveCurve steer_curve(3, 8, 1.002); // lower brings more linear - more sensitive, middle value higher mean more responsive near centre

// CurveChassis = lemlib::Chassis + moveToPoseCurve (see util/curveChassis.hpp)
inline CurveChassis chassis(drivetrain,
                            lateral_controller,
                            angular_controller,
                            sensors,
                            &throttle_curve,
                            &steer_curve);

// PNEUMATICS //
inline pros::adi::DigitalOut clawPivot('A');




// MOTORS (negative port = reversed) //

// arm (still called lift in the code)
inline pros::MotorGroup lift({11}, pros::MotorGearset::green);

// intake
inline pros::Motor claw(-12, pros::MotorGearset::green);
inline pros::Motor toggleMotor(-15, pros::MotorGearset::green); // placeholder port, 3 is now drivetrain


// SENSORS
inline pros::Distance leftDistance(13); // placeholder port, 11 is now the arm
inline pros::Distance rightDistance(19);
inline pros::Distance frontDistance(16);
inline pros::Distance backDistance(20);

inline pros::Optical toggleColor(17);
inline pros::Rotation liftRot(14);