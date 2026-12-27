#include "main.h"
#include "eternity_template/auton/pidAutoTuner.hpp"
#if PID_AUTO_TUNER
#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <new>

namespace pidAutoTuner {
// ============================================================================
// Tuner settings
// ============================================================================

//turning relay test
const float RELAY_POWER = 50;       //motor power for the relay swing (out of 127)
const float RELAY_HYSTERESIS = 0.5; //degrees past the target before the relay flips
const int RELAY_CYCLES = 7;         //swings to run, the first 2 are thrown out
const float RELAY_MAX_SWING = 60;   //degrees, give up if the swing gets bigger than this

//lemlib's motion loops run every 10ms and its PID has no dt, so kD is per loop
//instead of per second. this converts the relay result into lemlib units
const float LOOP_DT = 0.01;

//repeat-and-adjust search
const int TURN_TRIALS = 20;
const int LATERAL_TRIALS = 16;
const float TURN_ANGLE = 90;   //degrees
const float LATERAL_DIST = 24; //inches

//cost of a move, lower is better. time is in seconds, so e.g. 1 degree of
//turn overshoot counts the same as 0.1s of extra time
const float TURN_OVERSHOOT_WEIGHT = 0.1;    //per degree
const float TURN_ERROR_WEIGHT = 0.2;        //per degree
const float LATERAL_OVERSHOOT_WEIGHT = 0.2; //per inch
const float LATERAL_ERROR_WEIGHT = 0.3;     //per inch

struct Gains {
    float kP;
    float kD;
};

//multiple runs: the tuner runs the full search this many times, then tests
//each run's result COMPARE_REPEATS more times and picks the lowest average.
//up/down on the menu changes the run count. before each run after the first,
//and before the compare, it stops so the robot can be put back (A goes on)
const int DEFAULT_RUNS = 3;
const int MAX_RUNS = 5; //more won't fit on the brain screen
const int COMPARE_REPEATS = 5;

//steering gains editor before lateral tuning. full stick changes the gain by
//this much per second, half stick by a quarter of it for fine adjustment
const float EDIT_KP_RATE = 1;
const float EDIT_KD_RATE = 5;

//motor heat. v5 motors cut their current limit in 4 steps as they heat up:
//50%, 25%, 12.5%, then 0% (vex kb). vex doesn't publish the temperatures, the
//commonly quoted ones are 55, 60, 65 and 70C. it limits current, not voltage,
//so a hot motor keeps its top speed but loses torque. a trial on hot motors
//accelerates slower and pulls toward the cooler side, so its cost is junk.
//
//before every trial, if any drive motor is at TEMP_PAUSE or above, or reports
//its over-temperature flag, the tuner stops and waits until they're all at
//TEMP_RESUME or below (A skips the wait). the motors only report temperature
//in 5C steps, so keep these multiples of 5. the terminal log marks flagged
//motors with *, so if the flag trips below 55C, lower TEMP_PAUSE to match
const double TEMP_PAUSE = 55;  //C, red on the brain
const double TEMP_RESUME = 50; //C, yellow on the brain (one step from losing power)

// ============================================================================
// Helpers
// ============================================================================

bool aborted = false;
bool pauseRequested = false;

//B stops everything, Y pauses (see pauseMenu). checked inside every loop that
//moves the robot, true means stop moving and return
bool checkAbort() {
    if (!controller.is_connected() || controller.get_digital(pros::E_CONTROLLER_DIGITAL_B)) aborted = true;
    if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_Y)) pauseRequested = true;
    return aborted || pauseRequested;
}

//true if the current trial was cut short, by B or Y
bool stopped() { return aborted || pauseRequested; }

void stopDrive() {
    chassis.cancelAllMotions();
    left_dt.move(0);
    right_dt.move(0);
}

float heading() { return std::remainder(chassis.getPose().theta, 360.0f); }
float posY() { return chassis.getPose().y; }

//what the tuner page of the controller shows. show() writes it, the
//controller task (see controllerTask) sends it to the controller
pros::Mutex tunerPageMutex;
char tunerPage[3][32] = {};

//prints a line to the brain screen, and for lines 0-2 to the tuner page of the
//controller. doesn't wait for the controller, the controller task does that
void show(int line, const char* fmt, ...) {
    char buf[48];
    va_list args;
    va_start(args, fmt);
    vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);

    pros::screen::print(pros::E_TEXT_MEDIUM, line, "%-40s", buf);
    if (line < 3) {
        tunerPageMutex.take();
        snprintf(tunerPage[line], sizeof(tunerPage[line]), "%s", buf);
        tunerPageMutex.give();
    }
}

//lemlib's PID gains are const, so the only way to change them at runtime is to
//rebuild the PID object in place. only safe while no motion is running.
//kI is always 0 while tuning, so the sign flip reset flag doesn't matter
void setTurnGains(float kP, float kD) {
    chassis.angularPID.~PID();
    new (&chassis.angularPID) lemlib::PID(kP, 0, kD, angular_controller.windupRange, true);
}

//lemlib's gains are protected, so keep a copy of the turning gains that should
//stay loaded. trials change the PID constantly, this only changes on a result
Gains savedTurn = {angular_controller.kP, angular_controller.kD};

void keepTurnGains(float kP, float kD) {
    setTurnGains(kP, kD);
    savedTurn = {kP, kD};
}

void setLateralGains(float kP, float kD) {
    chassis.lateralPID.~PID();
    new (&chassis.lateralPID) lemlib::PID(kP, 0, kD, lateral_controller.windupRange, true);
}

// ============================================================================
// Motor heat
// ============================================================================

//hottest drive motor right now, in C. an unplugged motor reads as infinity,
//so those are skipped, otherwise the tuner would wait to cool forever
double driveTemp() {
    double hottest = 0;
    for (double t : left_dt.get_temperature_all())
        if (std::isfinite(t)) hottest = std::max(hottest, t);
    for (double t : right_dt.get_temperature_all())
        if (std::isfinite(t)) hottest = std::max(hottest, t);
    return hottest;
}

//true if any drive motor says it's over its temperature limit
bool driveOverTemp() {
    for (int32_t f : left_dt.is_over_temp_all())
        if (f == 1) return true;
    for (int32_t f : right_dt.is_over_temp_all())
        if (f == 1) return true;
    return false;
}

//true if the motors are hot enough to be losing power
bool driveHot() { return driveTemp() >= TEMP_PAUSE || driveOverTemp(); }

//brain line 3 is a coloured bar with the battery and drive temp:
//green is fine, yellow is one step from losing power, red is losing power
void showTempBar() {
    double t = driveTemp();
    pros::Color bg = pros::Color::green, fg = pros::Color::white;
    const char* label = "ok";
    if (driveHot()) {
        bg = pros::Color::red;
        label = "HOT, losing power";
    } else if (t >= TEMP_RESUME) {
        bg = pros::Color::yellow;
        fg = pros::Color::black;
        label = "warm";
    }

    char buf[48];
    snprintf(buf, sizeof(buf), "Batt %.0f%%  Drive %.0fC  %s", pros::battery::get_capacity(), t, label);
    //text is drawn over the eraser colour, so the padding fills the bar
    pros::screen::set_eraser(bg);
    pros::screen::set_pen(fg);
    pros::screen::print(pros::E_TEXT_MEDIUM, 3, "%-40s", buf);
    pros::screen::set_eraser(pros::Color::black);
    pros::screen::set_pen(pros::Color::white);
}

//prints every drive motor's temperature, so a side that runs hotter shows up.
//* means that motor's over-temperature flag is set. also refreshes the bar
void logTemps() {
    std::vector<double> lt = left_dt.get_temperature_all(), rt = right_dt.get_temperature_all();
    std::vector<int32_t> lf = left_dt.is_over_temp_all(), rf = right_dt.is_over_temp_all();
    printf("  temps L");
    for (size_t i = 0; i < lt.size(); i++) printf(" %.0f%s", lt[i], i < lf.size() && lf[i] == 1 ? "*" : "");
    printf("  R");
    for (size_t i = 0; i < rt.size(); i++) printf(" %.0f%s", rt[i], i < rf.size() && rf[i] == 1 ? "*" : "");
    printf("\n");
    showTempBar();
}

// ============================================================================
// Controller pages
//
// The controller screen only fits 3 short lines, so it has pages and R1 flips
// between them, at any time, even mid-trial:
//   tuner - what the tuner is doing (whatever show() last wrote)
//   temps - each drive motor's temperature, * = over-temperature flag
//   pose  - where odom thinks the robot is, and the battery
// A task owns the controller screen. It only takes one update every 50ms, so
// the task sends one changed line at a time and the tuner never waits on it.
// ============================================================================

const int CTRL_PAGES = 3;

//one temps page row, e.g. "L 45 50* 45"
void tempRow(char* out, size_t size, char side, pros::MotorGroup& motors) {
    std::vector<double> temps = motors.get_temperature_all();
    std::vector<int32_t> flags = motors.is_over_temp_all();
    int n = snprintf(out, size, "%c", side);
    for (size_t i = 0; i < temps.size() && n < (int)size; i++)
        n += snprintf(out + n, size - n, " %.0f%s", temps[i], i < flags.size() && flags[i] == 1 ? "*" : "");
}

//fills `lines` with what the given page should show right now
void buildPage(int page, char lines[3][32]) {
    if (page == 0) {
        tunerPageMutex.take();
        for (int i = 0; i < 3; i++) snprintf(lines[i], 32, "%s", tunerPage[i]);
        tunerPageMutex.give();
    } else if (page == 1) {
        double t = driveTemp();
        const char* label = driveHot() ? "HOT" : t >= TEMP_RESUME ? "warm" : "ok";
        snprintf(lines[0], 32, "TEMP %.0fC %s", t, label);
        tempRow(lines[1], 32, 'L', left_dt);
        tempRow(lines[2], 32, 'R', right_dt);
    } else {
        lemlib::Pose p = chassis.getPose();
        snprintf(lines[0], 32, "POSE batt %.0f%%", pros::battery::get_capacity());
        snprintf(lines[1], 32, "x%.1f y%.1f", p.x, p.y);
        snprintf(lines[2], 32, "h %.1f", p.theta);
    }
}

void controllerTask() {
    int page = 0;
    char sent[3][32];
    //something no page shows, so every line gets sent the first time
    for (int i = 0; i < 3; i++) snprintf(sent[i], 32, "\x01");

    while (true) {
        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_R1)) page = (page + 1) % CTRL_PAGES;

        char want[3][32];
        buildPage(page, want);
        //send the first line that changed, then rebuild, so R1 and new text
        //show up fast instead of waiting for a whole page to go out
        for (int i = 0; i < 3; i++) {
            if (strcmp(want[i], sent[i]) == 0) continue;
            controller.clear_line(i);
            pros::delay(55);
            controller.print(i, 0, "%s", want[i]);
            pros::delay(55);
            snprintf(sent[i], 32, "%s", want[i]);
            break;
        }
        pros::delay(20);
    }
}

//called before every trial. if the drive is hot, stops and waits for it to
//cool so the trial isn't run on derated motors. a good time to point a fan at
//it. A skips the wait for this trial only, B still stops everything
void waitForCool() {
    if (!driveHot()) return;

    double t = driveTemp();
    stopDrive();
    printf("  drive at %.0fC, cooling to %.0fC\n", t, TEMP_RESUME);
    logTemps();
    uint32_t start = pros::millis();
    double shown = -1;
    while (t > TEMP_RESUME || driveOverTemp()) {
        if (checkAbort()) return;
        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) {
            printf("  cooling skipped at %.0fC, this trial is on hot motors\n", t);
            show(0, "Skipped, running");
            show(1, "");
            return;
        }
        if (t != shown) {
            show(0, "Cooling %.0fC->%.0fC", t, TEMP_RESUME);
            show(1, "motors too hot");
            show(2, "A:skip  B:stop");
            showTempBar();
            shown = t;
        }
        pros::delay(20);
        t = driveTemp();
    }
    showTempBar();
    printf("  cooled in %.0fs\n", (pros::millis() - start) / 1000.0);
    //replace the cooling message, otherwise it stays up for the whole next trial
    show(0, "Cooled, running");
    show(1, "");
}

// ============================================================================
// Measuring a move
// ============================================================================

struct MoveResult {
    float time;      //seconds until lemlib ended the motion
    float overshoot; //how far it went past the target, never negative
    float error;     //distance from the target once it stopped
};

//watches a motion that was started async. `read` gives the value being moved
//(heading or distance), start and target set which direction counts as overshoot
MoveResult watchMotion(float (*read)(), float start, float target) {
    float dir = target > start ? 1 : -1;
    uint32_t startTime = pros::millis();
    float overshoot = 0;

    while (chassis.isInMotion()) {
        if (checkAbort()) {
            stopDrive();
            return {};
        }
        overshoot = std::max(overshoot, (read() - target) * dir);
        pros::delay(10);
    }
    float time = (pros::millis() - startTime) / 1000.0;

    //keep watching while the robot coasts to a stop
    for (int i = 0; i < 25; i++) {
        if (checkAbort()) {
            stopDrive();
            return {};
        }
        overshoot = std::max(overshoot, (read() - target) * dir);
        pros::delay(10);
    }
    return {time, overshoot, std::fabs(read() - target)};
}

// ============================================================================
// Pause
//
// Y during a trial stops the robot and lets it be put back, by hand (the drive
// goes limp) or with the sticks. Y again resets the pose to 0,0,0 and redoes
// just the move it was paused on (not the whole trial) with the same gains, so
// a drift that needed rescuing doesn't count. B while paused stops everything.
// ============================================================================

//lets the robot be pushed (the drive goes limp) or driven with the sticks
//until `go` is pressed. B sets aborted and returns straight away
void driveBack(pros::controller_digital_e_t go) {
    stopDrive();
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_COAST);
    while (true) {
        if (!controller.is_connected() || controller.get_digital(pros::E_CONTROLLER_DIGITAL_B)) {
            aborted = true;
            break;
        }
        if (controller.get_digital_new_press(go)) break;
        chassis.arcade(controller.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_Y),
                       controller.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_X));
        pros::delay(20);
    }
    stopDrive();
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_BRAKE);
}

//wherever the robot is when Y is pressed becomes 0,0,0
void pauseMenu() {
    stopDrive();
    pauseRequested = false;
    printf("  paused, this move will be redone\n");
    show(0, "PAUSED  Y:resume");
    show(1, "push/drive back");
    show(2, "B: stop");

    driveBack(pros::E_CONTROLLER_DIGITAL_Y);
    if (aborted) return;
    chassis.setPose(0, 0, 0);
    printf("  resumed, pose reset to 0,0,0\n");
    show(0, "Resuming");
    show(1, "");
    show(2, "B:stop  Y:pause");
    pros::delay(500); //time to get hands clear
}

//between runs (and before the compare), stops so the robot can be put back
//where it started in case it drifted over the last run. wherever it faces
//when A is pressed becomes straight ahead (heading 0), same as the menu
void resetBetweenRuns(const char* next) {
    printf("\n  waiting for reset before %s\n", next);
    show(0, "RESET robot A:go");
    show(1, "next: %s", next);
    show(2, "B: stop");

    driveBack(pros::E_CONTROLLER_DIGITAL_A);
    if (aborted) return;

    chassis.setPose(0, 0, 0);
    printf("  reset done, starting %s\n", next);
    show(0, "Starting %s", next);
    show(1, "");
    show(2, "B:stop  Y:pause");
    pros::delay(500); //time to get hands clear
}

// ============================================================================
// Trials
// ============================================================================

//start of every trial: waits for the motors to cool (a pause while cooling
//goes to the pause menu), then resets the pose to 0,0,0 so every trial starts
//from the same place. false means B was pressed
bool startTrial() {
    while (true) {
        waitForCool();
        if (!pauseRequested) break;
        pauseMenu();
        if (aborted) return false;
    }
    if (aborted) return false;
    logTemps();
    chassis.setPose(0, 0, 0);
    return true;
}

//runs a trial's moves: from 0 to targets[0], then targets[0] to targets[1].
//if a move gets paused, the pose is reset to 0,0,0 on resume and only that
//move is redone, the same distance as before (e.g. targets 90 then 0, paused
//on the second move, redoes 0 to -90). a move that finishes normally aims at
//its target as given, so the second move still corrects the first one's error.
//returns the average cost of the moves
float runMoves(const char* label, const char* unit, float (*read)(), void (*move)(float start, float target),
               const float* targets, int count, float overshootWeight, float errorWeight) {
    float offset = 0; //shifts the targets after a pause moved the zero
    float cost = 0;
    for (int i = 0; i < count; i++) {
        float from = i == 0 ? 0 : targets[i - 1];
        MoveResult r;
        float target;
        while (true) {
            float start = read();
            target = targets[i] + offset;
            move(start, target);
            r = watchMotion(read, start, target);
            if (aborted) return 0;
            if (!pauseRequested) break;
            pauseMenu();
            if (aborted) return 0;
            //the pose is 0 now, which stands for where this move started
            offset = -from;
        }
        cost += r.time + r.overshoot * overshootWeight + r.error * errorWeight;
        printf("  %s %+4.0f: %.2fs  overshoot %.2f %s  error %.2f %s\n", label, targets[i] - from, r.time,
               r.overshoot, unit, r.error, unit);
    }
    return cost / count;
}

void turnMove(float start, float target) { chassis.turnToHeading(target, 2000); }

void driveMove(float start, float target) { chassis.moveToPoint(0, target, 3000, {.forwards = target > start}); }

//one turn trial: turn TURN_ANGLE and back, returns the average cost of both
float turnTrial(float kP, float kD) {
    if (!startTrial()) return 0;
    setTurnGains(kP, kD);
    const float targets[] = {TURN_ANGLE, 0};
    return runMoves("turn", "deg", heading, turnMove, targets, 2, TURN_OVERSHOOT_WEIGHT, TURN_ERROR_WEIGHT);
}

//one lateral trial: drive LATERAL_DIST forward and back, returns the average cost of both
float lateralTrial(float kP, float kD) {
    if (!startTrial()) return 0;
    setLateralGains(kP, kD);
    const float targets[] = {LATERAL_DIST, 0};
    return runMoves("drive", "in", posY, driveMove, targets, 2, LATERAL_OVERSHOOT_WEIGHT, LATERAL_ERROR_WEIGHT);
}

// ============================================================================
// Relay test (turning starting point)
//
// Bang-bang turning around heading 0 makes the robot swing back and forth
// steadily. The size and speed of that swing give the "ultimate gain" Ku and
// "ultimate period" Tu, and the tuning rules below turn those into kP and kD.
// ============================================================================

struct RelayResult {
    bool ok;
    float ku;
    float tu;
    const char* failReason;
};

RelayResult relayTest() {
    chassis.setPose(0, 0, 0);
    float out = RELAY_POWER;
    bool started = false;
    uint32_t lastFlip = 0;
    float hi = -1e9, lo = 1e9;
    int cycles = 0, used = 0;
    float ampSum = 0, periodSum = 0;
    uint32_t startTime = pros::millis();

    while (cycles < RELAY_CYCLES) {
        if (checkAbort()) {
            stopDrive();
            return {false, 0, 0, "stopped"};
        }
        float h = heading();
        hi = std::max(hi, h);
        lo = std::min(lo, h);
        if (std::fabs(h) > RELAY_MAX_SWING) {
            stopDrive();
            return {false, 0, 0, "swing too big, lower RELAY_POWER"};
        }
        if (pros::millis() - startTime > 15000) {
            stopDrive();
            return {false, 0, 0, "no swing, raise RELAY_POWER"};
        }

        float error = 0 - h;
        if (out > 0 && error < -RELAY_HYSTERESIS) {
            out = -RELAY_POWER;
        } else if (out < 0 && error > RELAY_HYSTERESIS) {
            out = RELAY_POWER;
            //a full swing just finished, the first couple are still settling in
            uint32_t now = pros::millis();
            if (started) {
                cycles++;
                if (cycles > 2) {
                    ampSum += (hi - lo) / 2;
                    periodSum += (now - lastFlip) / 1000.0;
                    used++;
                }
            }
            started = true;
            lastFlip = now;
            hi = -1e9;
            lo = 1e9;
        }

        left_dt.move(out);
        right_dt.move(-out);
        pros::delay(10);
    }
    stopDrive();

    float amplitude = ampSum / used;
    float tu = periodSum / used;
    if (amplitude < RELAY_HYSTERESIS * 2) return {false, 0, 0, "swing too small, raise RELAY_POWER"};
    float ku = 4 * RELAY_POWER / (M_PI * std::sqrt(amplitude * amplitude - RELAY_HYSTERESIS * RELAY_HYSTERESIS));
    printf("relay: swing +-%.2f deg, period %.3fs -> Ku %.3f Tu %.3f\n", amplitude, tu, ku, tu);
    return {true, ku, tu, nullptr};
}

// ============================================================================
// Repeat-and-adjust search (twiddle)
//
// Each trial nudges one gain up or down and keeps the change if the cost went
// down. Steps grow after a win and shrink after a miss, so it closes in.
// ============================================================================

Gains twiddle(const char* name, float (*trial)(float, float), Gains start, int maxTrials) {
    float p[2] = {start.kP, start.kD};
    float step[2] = {std::max(p[0] * 0.25f, 0.1f), std::max(p[1] * 0.25f, 1.0f)};
    float bestP[2] = {p[0], p[1]};
    float best = 1e9;
    int trials = 0;

    //runs a trial with the current p, returns true if it beat the best so far
    auto tryGains = [&]() {
        printf("%s trial %d/%d: kP %.3f kD %.3f\n", name, trials + 1, maxTrials, p[0], p[1]);
        float cost = trial(p[0], p[1]);
        trials++;
        if (aborted) return false;
        bool better = cost < best;
        if (better) {
            best = cost;
            bestP[0] = p[0];
            bestP[1] = p[1];
        }
        printf("  cost %.3f%s\n", cost, better ? "  (new best)" : "");
        show(0, "%s %d/%d c%.2f", name, trials, maxTrials, cost);
        show(1, "kP%.2f kD%.2f", bestP[0], bestP[1]);
        show(2, "best %.2f Y:pause", best);
        return better;
    };

    tryGains();
    while (trials < maxTrials && !aborted) {
        for (int i = 0; i < 2 && trials < maxTrials && !aborted; i++) {
            p[i] += step[i];
            if (tryGains()) {
                step[i] *= 1.2;
                continue;
            }
            p[i] -= 2 * step[i];
            if (p[i] >= 0 && trials < maxTrials && !aborted && tryGains()) {
                step[i] *= 1.2;
                continue;
            }
            p[i] += step[i];
            step[i] *= 0.6;
        }
    }
    return {bestP[0], bestP[1]};
}

// ============================================================================
// Tuning modes
// ============================================================================

void showResult(const char* name, const char* settingsName, Gains g) {
    printf("\n==== %s %s ====\n", name, aborted ? "stopped early, best so far" : "done");
    printf("%s: kP %.2f  kI 0  kD %.2f\n\n", settingsName, g.kP, g.kD);

    //brain lines 4+ keep the last result while the menu is up
    pros::screen::print(pros::E_TEXT_MEDIUM, 4, "%-40s", aborted ? "Stopped early, best so far:" : "Done:");
    pros::screen::print(pros::E_TEXT_MEDIUM, 5, "%s:", settingsName);
    pros::screen::print(pros::E_TEXT_MEDIUM, 6, "kP %.2f  kI 0  kD %.2f       ", g.kP, g.kD);

    show(0, "%s %s", name, aborted ? "stopped" : "done");
    show(1, "kP%.2f kD%.2f", g.kP, g.kD);
    show(2, "A: menu");
    while (!controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) pros::delay(20);
}

//one full turning search: relay test for a starting point, then twiddle
Gains tuneTurning(const char* name) {
    Gains start = {angular_controller.kP, angular_controller.kD};

    printf("\n==== %s turn tuning ====\n", name);
    //the relay swing measures how fast the robot turns, so hot motors throw it off too
    //a paused relay test is redone from the start
    RelayResult relay = {};
    while (true) {
        waitForCool();
        if (!stopped()) {
            show(0, "%s: relay test", name);
            show(1, "");
            show(2, "B:stop  Y:pause");
            relay = relayTest();
        }
        if (!pauseRequested) break;
        pauseMenu();
        if (aborted) return start;
    }
    if (aborted) return start;

    if (relay.ok) {
        //"some overshoot" Ziegler-Nichols rules with the I term dropped. it's
        //a gentler start than classic Z-N, and the search refines it anyway
        float kP = 0.33 * relay.ku;
        float td = relay.tu / 3;
        start = {kP, kP * td / LOOP_DT};
        printf("relay start gains: kP %.3f kD %.3f\n", start.kP, start.kD);
    } else {
        printf("relay failed (%s), starting from config gains\n", relay.failReason);
        show(0, "Relay failed");
        show(1, "%s", relay.failReason);
        pros::delay(2000);
    }
    pros::delay(500);

    return twiddle(name, turnTrial, start, TURN_TRIALS);
}

//one full lateral search, starting from the config gains
Gains tuneLateral(const char* name) {
    show(0, "%s: lateral", name);
    show(1, "needs 4ft clear");
    show(2, "B:stop  Y:pause");
    printf("\n==== %s lateral tuning ====\n", name);
    pros::delay(1000);

    return twiddle(name, lateralTrial, {lateral_controller.kP, lateral_controller.kD}, LATERAL_TRIALS);
}

//runs every candidate COMPARE_REPEATS times and shows the average cost of each.
//the candidates take turns (1,2,3,1,2,3...) so battery drain hits them all
//the same instead of making the last one look worse
void compare(const char* name, const char* settingsName, float (*trial)(float, float), void (*setGains)(float, float),
             const Gains* candidates, int count) {
    float total[8] = {};
    float lo[8], hi[8];
    int runs[8] = {};
    count = std::min(count, 8);

    show(0, "%s compare", name);
    show(1, "%d sets x %d", count, COMPARE_REPEATS);
    show(2, "B:stop  Y:pause");
    printf("\n==== %s compare ====\n", name);
    pros::delay(1000);

    for (int rep = 0; rep < COMPARE_REPEATS && !aborted; rep++) {
        for (int i = 0; i < count && !aborted; i++) {
            printf("%s set %d, run %d/%d: kP %.3f kD %.3f\n", name, i + 1, rep + 1, COMPARE_REPEATS, candidates[i].kP,
                   candidates[i].kD);
            float cost = trial(candidates[i].kP, candidates[i].kD);
            if (aborted) break;
            lo[i] = runs[i] ? std::min(lo[i], cost) : cost;
            hi[i] = runs[i] ? std::max(hi[i], cost) : cost;
            total[i] += cost;
            runs[i]++;
            printf("  cost %.3f\n", cost);
            show(0, "%s run %d/%d", name, rep + 1, COMPARE_REPEATS);
            show(1, "set %d c%.2f", i + 1, cost);
        }
    }

    //lowest average wins
    int best = -1;
    printf("\n==== %s compare %s ====\n", name, aborted ? "stopped early" : "done");
    for (int line = 4; line < 12; line++) pros::screen::print(pros::E_TEXT_MEDIUM, line, "%-40s", "");
    pros::screen::print(pros::E_TEXT_MEDIUM, 4, "%s, lower = better:", settingsName);
    for (int i = 0; i < count; i++) {
        if (runs[i] == 0) continue;
        float avg = total[i] / runs[i];
        if (best < 0 || avg < total[best] / runs[best]) best = i;
        printf("set %d: kP %.2f kD %.2f  avg %.3f  (%.3f-%.3f, %d runs)\n", i + 1, candidates[i].kP, candidates[i].kD,
               avg, lo[i], hi[i], runs[i]);
        pros::screen::print(pros::E_TEXT_MEDIUM, 5 + i, "%d: kP%.2f kD%.2f  %.2f (%.2f-%.2f)", i + 1, candidates[i].kP,
                            candidates[i].kD, avg, lo[i], hi[i]);
    }
    if (best < 0) return;
    printf("best: set %d\n\n", best + 1);

    //keep the winner so lateral tuning this session uses it
    setGains(candidates[best].kP, candidates[best].kD);
    show(0, "Best: run %d", best + 1);
    show(1, "kP%.2f kD%.2f", candidates[best].kP, candidates[best].kD);
    show(2, "A: menu");
    while (!controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) pros::delay(20);
}

//does `runs` full searches, then compares their results to pick the best.
//with one run there's nothing to compare, so it just shows that result
void tune(const char* name, const char* settingsName, Gains (*search)(const char*), float (*trial)(float, float),
          void (*setGains)(float, float), int runs) {
    Gains results[MAX_RUNS];
    int done = 0;

    for (int line = 4; line < 12; line++) pros::screen::print(pros::E_TEXT_MEDIUM, line, "%-40s", "");
    for (int r = 0; r < runs && !aborted; r++) {
        char runName[16];
        snprintf(runName, sizeof(runName), "%s%d", name, r + 1);
        //the first run starts from the menu, where the robot was just lined up
        if (r > 0) {
            char next[24];
            snprintf(next, sizeof(next), "run %d/%d", r + 1, runs);
            resetBetweenRuns(next);
            if (aborted) break;
        }
        Gains g = search(runName);
        if (aborted) break;
        results[done++] = g;
        printf("%s run %d result: kP %.3f kD %.3f\n", name, r + 1, g.kP, g.kD);
        pros::screen::print(pros::E_TEXT_MEDIUM, 4 + r, "Run %d: kP %.2f  kD %.2f       ", r + 1, g.kP, g.kD);
    }

    if (aborted) {
        //a run that was cut short isn't finished, so only list the full ones
        printf("\n==== %s stopped, %d of %d runs finished ====\n", name, done, runs);
        show(0, "%s stopped", name);
        show(1, "%d runs done", done);
        show(2, "A: menu");
        while (!controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) pros::delay(20);
        return;
    }

    if (done == 1) {
        setGains(results[0].kP, results[0].kD);
        showResult(name, settingsName, results[0]);
        return;
    }
    resetBetweenRuns("compare");
    if (aborted) {
        //every search finished, so they're all listed on the brain already
        printf("\n==== %s stopped before compare, %d runs finished ====\n", name, done);
        show(0, "%s stopped", name);
        show(1, "%d runs done", done);
        show(2, "A: menu");
        while (!controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) pros::delay(20);
        return;
    }
    compare(name, settingsName, trial, setGains, results, done);
}

//stick position as -1 to 1, squared so small pushes give fine control
float stickRate(pros::controller_analog_e_t stick) {
    float v = controller.get_analog(stick) / 127.0;
    if (std::fabs(v) < 0.05) return 0;
    return v * std::fabs(v);
}

//before lateral tuning, lets the turning gains it steers with be set with the
//sticks, so turning doesn't need re-tuning after a restart. false means go back
bool editTurnGains() {
    Gains g = savedTurn;
    Gains shown = {-1, -1};

    for (int line = 4; line < 12; line++) pros::screen::print(pros::E_TEXT_MEDIUM, line, "%-40s", "");
    pros::screen::print(pros::E_TEXT_MEDIUM, 4, "Turning gains lateral steers with:");
    pros::screen::print(pros::E_TEXT_MEDIUM, 5, "Left stick: kP   Right stick: kD");
    pros::screen::print(pros::E_TEXT_MEDIUM, 6, "A: start  B: back  X: code defaults");
    show(0, "Steer gains  A:go");
    show(2, "B:back X:defaults");

    uint32_t last = pros::millis();
    while (true) {
        //scale by real time passed, so the rate is per second no matter how long a loop takes
        uint32_t now = pros::millis();
        float dt = (now - last) / 1000.0;
        last = now;
        g.kP = std::max(0.0f, g.kP + stickRate(pros::E_CONTROLLER_ANALOG_LEFT_Y) * EDIT_KP_RATE * dt);
        g.kD = std::max(0.0f, g.kD + stickRate(pros::E_CONTROLLER_ANALOG_RIGHT_Y) * EDIT_KD_RATE * dt);

        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_X)) g = {angular_controller.kP, angular_controller.kD};
        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_B)) return false;
        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) break;

        if (g.kP != shown.kP || g.kD != shown.kD) {
            show(1, "kP%.2f kD%.2f", g.kP, g.kD);
            pros::screen::print(pros::E_TEXT_MEDIUM, 7, "kP %.2f  kD %.2f       ", g.kP, g.kD);
            shown = g;
        }
        pros::delay(20);
    }

    keepTurnGains(g.kP, g.kD);
    printf("lateral steering with turn gains: kP %.3f kD %.3f\n", g.kP, g.kD);
    return true;
}

// ============================================================================
// Odom sensor check
//
// If a tracking wheel or the IMU isn't detected, LemLib reads its error value
// as a real reading and the pose jumps hundreds of thousands of inches (an
// unplugged 2" wheel gives x = -398232), then stops tracking that direction.
// ============================================================================

struct OdomSensor {
    const char* shortName; // fits on the controller, e.g. "H18"
    const char* name;
    int port;
    pros::DeviceType type;
    bool configured;
};

const OdomSensor ODOM_SENSORS[] = {
    {"V", "Vertical wheel", verticalEnc.get_port(), pros::DeviceType::rotation,
     sensors.vertical1 == &verticalTrackingWheel || sensors.vertical2 == &verticalTrackingWheel},
    {"H", "Horizontal wheel", horizontalEnc.get_port(), pros::DeviceType::rotation,
     sensors.horizontal1 == &horizontalTrackingWheel || sensors.horizontal2 == &horizontalTrackingWheel},
    {"IMU", "IMU", imu.get_port(), pros::DeviceType::imu, sensors.imu == &imu},
};

// writes the missing sensors as short names into `out` (e.g. "H18 IMU12") and
// returns how many are missing
int missingOdomSensors(char* out, size_t outSize) {
    int missing = 0;
    size_t len = 0;
    out[0] = '\0';
    for (const OdomSensor& s : ODOM_SENSORS) {
        if (!s.configured || pros::Device::get_plugged_type(s.port) == s.type) continue;
        missing++;
        int n = snprintf(out + len, outSize - len, "%s%s%d", len > 0 ? " " : "", s.shortName, s.port);
        if (n > 0) len += std::min((size_t)n, outSize - len - 1);
    }
    return missing;
}

// runs at startup before calibrating. if an odom sensor is missing, shows what's
// missing on the brain and controller and waits. clears on its own once the
// sensor is plugged in, or A carries on anyway
void checkOdomSensors() {
    char missing[48];
    if (missingOdomSensors(missing, sizeof(missing)) == 0) return;

    controller.rumble("---");
    pros::delay(60); // controller needs time between writes
    char shown[48] = "";
    while (missingOdomSensors(missing, sizeof(missing)) > 0) {
        pros::screen::erase();
        pros::screen::set_pen(pros::Color::red);
        pros::screen::print(pros::E_TEXT_LARGE, 0, "ODOM SENSOR MISSING");
        pros::screen::set_pen(pros::Color::white);
        int line = 3;
        for (const OdomSensor& s : ODOM_SENSORS) {
            if (!s.configured || pros::Device::get_plugged_type(s.port) == s.type) continue;
            pros::screen::print(pros::E_TEXT_MEDIUM, line++, "%s not found on port %d", s.name, s.port);
        }
        pros::screen::print(pros::E_TEXT_MEDIUM, line + 1, "Check the cable and port. Pose will be wrong.");
        pros::screen::print(pros::E_TEXT_MEDIUM, line + 2, "A: carry on anyway");

        if (strcmp(missing, shown) != 0) {
            controller.print(0, 0, "NO %-12s", missing);
            snprintf(shown, sizeof(shown), "%s", missing);
        }

        if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_A)) break;
        pros::delay(100);
    }
    pros::delay(60);
    controller.clear_line(0);
    pros::delay(60);
    pros::screen::erase();
}

// ============================================================================
// Competition control
// ============================================================================

void initialize() {
    //warn (and wait) if a tracking wheel or the IMU isn't plugged in
    checkOdomSensors();

    pros::screen::erase();
    pros::screen::print(pros::E_TEXT_MEDIUM, 0, "Calibrating...");
    chassis.calibrate();
    chassis.setBrakeMode(pros::E_MOTOR_BRAKE_BRAKE);


    //owns the controller screen, R1 flips pages
    static pros::Task ctrlTask(controllerTask);
}
/**
 * Tuner menu. The sticks drive the robot so it can be lined up, Up and Down
 * set how many runs to do, then Left tunes turning and Right tunes lateral.
 * Tune turning first, lateral uses the turning PID to drive straight.
 */
void opcontrol() {
    int runs = DEFAULT_RUNS;
    while (true) {
        stopDrive();
        aborted = false;
        pauseRequested = false;

        show(0, "<: Turn  >: Lat");
        show(1, "Runs: %d  (^/v)", runs);
        show(2, "B:stop  R1:page");

        bool turn = false;
        double shownTemp = -1;
        bool shownFlag = false;
        while (true) {
            if (!controller.is_connected()) {
                stopDrive();
                pros::delay(100);
                continue;
            }
            //keep the temp bar live, so hot motors show up before tuning
            //starts instead of as a cooling wait on the first trial
            double temp = driveTemp();
            bool flag = driveOverTemp();
            if (temp != shownTemp || flag != shownFlag) {
                showTempBar();
                shownTemp = temp;
                shownFlag = flag;
            }
            int leftY = controller.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_Y);
            int rightX = controller.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_X);
            // move the robot
            chassis.arcade(leftY, rightX);
            if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_UP) && runs < MAX_RUNS) {
                runs++;
                show(1, "Runs: %d  (^/v)", runs);
            }
            if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_DOWN) && runs > 1) {
                runs--;
                show(1, "Runs: %d  (^/v)", runs);
            }
            if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_LEFT)) {
                turn = true;
                break;
            }
            if (controller.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_RIGHT)) break;
            pros::delay(20);
        }
        stopDrive();
        //the robot was just lined up with the sticks, so wherever it faces now
        //is straight ahead (every trial resets to 0,0,0 again anyway)
        chassis.setPose(0, 0, 0);

        //the winning gains stay loaded, so lateral tuning this session holds
        //heading with the tuned turning PID
        if (turn) tune("Turn", "angular_controller", tuneTurning, turnTrial, keepTurnGains, runs);
        else if (editTurnGains()) tune("Lat", "lateral_controller", tuneLateral, lateralTrial, setLateralGains, runs);

        if (aborted) stopDrive();
    }
}
} // namespace pidAutoTuner
#endif
