#include "main.h"

// Tap L2: spin the toggle to the other color (red <-> blue), then stop.
// Tap again while it is spinning to stop it. Never blocks the drive loop.
void handleToggle() {
    static const char* target = nullptr; // color being spun to, nullptr = idle

    if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_L2)) {
        if (target != nullptr) target = nullptr;
        else target = toggleSeesColor("red") ? "blue" : "red";
    }

    if (target != nullptr && toggleSeesColor(target)) target = nullptr;

    toggleMotor.set_brake_mode(pros::MotorBrake::hold);
    if (target != nullptr) toggleMotor.move(-70);
    else toggleMotor.brake();
}
