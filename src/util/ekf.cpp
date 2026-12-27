#include "main.h"
#include "eternity_template/util/distanceMounts.hpp"
#include <cctype>
#include <cmath>
#include <iterator>

namespace {
std::atomic<unsigned> poseRevision{0};
std::atomic<float> appliedX{0}, appliedY{0};
std::atomic<bool> enabled{false};
std::atomic<bool> reseed{false};
constexpr float wall = 71;            // inside wall faces, in
constexpr float toRad = M_PI / 180;

// tuning
constexpr float qPerIn = 0.01;        // variance odom gains per inch driven, in^2
constexpr float qPerRad = 0.04;       // and per radian turned
constexpr float pStart = 1;           // variance right after a setPose
constexpr float pMin = 0.04;          // never trust odom better than 0.2 in
constexpr float gate = 3;             // drop readings more than this many sigmas off
constexpr float minSquare = 0.966;    // beam must be within 15 deg of square to the wall
constexpr float maxTurn = 1 * toRad;  // no readings while turning faster than this per step
constexpr float maxAlong = 0.1;       // or from a beam the robot moves along faster than this, in per step
constexpr float jump = 4;             // a pose change this big in one step is a setPose
constexpr bool logging = true;        // 5 Hz "EKF,..." lines on stdout

// Side is positive to the right when looking along the beam.
using namespace distanceMounts;
struct Sensor { pros::Distance* dev; float angle, along, side; char tag; };
Sensor distSensors[] = {
    {&frontDistance, 0, frontForward, frontRight, 'F'},
    {&rightDistance, 90, sideOutward, -sideForward, 'R'},
    {&leftDistance, -90, sideOutward, sideForward, 'L'},
};
constexpr int sensorCount = std::size(distSensors);

float est[2], var[2] = {pStart, pStart}, fix[2]; // x/y estimate, its variance, total correction
lemlib::Pose last(1e6, 1e6, 0);                  // far away so the first step seeds
} // namespace

unsigned ekf::revision() { return poseRevision.load(); }
ekf::Applied ekf::applied() { return {appliedX.load(), appliedY.load(), enabled.load()}; }

void ekf::update(bool correct) {
    int32_t raw[sensorCount];
    for (int i = 0; i < sensorCount; i++) raw[i] = distSensors[i].dev->get();

    // nothing below blocks until setPose, so lemlib's odom task can't run in between
    lemlib::Pose pose = chassis.getPose();
    float d[2] = {pose.x - last.x, pose.y - last.y};
    float dist = std::hypot(d[0], d[1]);
    float turn = std::abs(pose.theta - last.theta) * toRad;
    last = pose;

    // predict: follow odom, grow the variance with distance and turning
    if (reseed.exchange(false) || dist > jump) {
        est[0] = pose.x, est[1] = pose.y;
        var[0] = var[1] = pStart;
        fix[0] = fix[1] = 0;
    } else {
        for (int a = 0; a < 2; a++) est[a] += d[a], var[a] += qPerIn * dist + qPerRad * turn;
    }

    // correct: each sensor square to a wall measures x or y
    char used[sensorCount + 1] = {};
    for (int i = 0; i < sensorCount; i++) used[i] = '-';
    bool changed = false;
    for (int i = 0; i < sensorCount && turn < maxTurn; i++) {
        const Sensor& s = distSensors[i];
        if (raw[i] < 20 || raw[i] > 2000) continue;
        float range = raw[i] / 25.4f + s.along;
        float ang = (pose.theta + s.angle) * toRad;
        float beam[2] = {std::sin(ang), std::cos(ang)};  // 0 deg = +y, clockwise
        float right[2] = {beam[1], -beam[0]};
        int a = std::abs(beam[0]) > std::abs(beam[1]) ? 0 : 1; // axis this beam measures
        int o = 1 - a;
        if (std::abs(beam[a]) < minSquare) continue;
        // readings are ~40 ms old, so driving at the wall would drag the estimate back
        if (std::abs(d[0] * beam[0] + d[1] * beam[1]) > maxAlong) continue;

        // skip if the beam would reach the side wall first (corners)
        float expected = (std::copysign(wall, beam[a]) - est[a] - s.side * right[a]) / beam[a];
        float sideWall = std::abs(beam[o]) > 1e-3f
            ? (std::copysign(wall, beam[o]) - est[o] - s.side * right[o]) / beam[o] : 1e9f;
        if (sideWall < expected + 4) continue;

        // sensor noise, more when far or off square
        float sd = 0.5f + 0.04f * range + (2 + 0.02f * range) * std::abs(beam[o]);
        float innov = (expected - range) * beam[a];
        float total = var[a] + sd * sd;
        if (innov * innov > gate * gate * total) { used[i] = std::tolower(s.tag); continue; }

        float k = var[a] / total;
        est[a] += k * innov;
        fix[a] += k * innov;
        var[a] = std::max(pMin, var[a] * (1 - k));
        used[i] = s.tag;
        changed = true;
    }

    if (correct && enabled.load() && changed) {
        // Lifetime totals survive filter reseeds. Only count actual pose writes.
        ++poseRevision;
        chassis.setPose(est[0], est[1], pose.theta);
        appliedX = appliedX.load() + (est[0] - pose.x);
        appliedY = appliedY.load() + (est[1] - pose.y);
        ++poseRevision;
        last.x = est[0], last.y = est[1];
    }

    // x, y, sd x, sd y, total correction x, y, sensors (caps = used, lower = rejected)
    static int step = 0;
    if (logging && ++step % 10 == 0)
        printf("EKF,%lu,%.2f,%.2f,%.2f,%.2f,%+.2f,%+.2f,%s\n", (unsigned long)pros::millis(),
               est[0], est[1], std::sqrt(var[0]), std::sqrt(var[1]), fix[0], fix[1], used);
}

void ekf::setCorrections(bool correct) {
    reseed = true;
    enabled = correct;
}

void ekf::start(bool correct) {
    setCorrections(correct);
    // one above lemlib's odom task (default priority) so it can't interrupt an update
    static pros::Task task([] {
        while (true) {
            update(enabled.load());
            pros::delay(20);
        }
    }, TASK_PRIORITY_DEFAULT + 1);
}
