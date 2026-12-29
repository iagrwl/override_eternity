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
constexpr float fullTrustCos = 0.966f; // original behavior within ~15 degrees of square
constexpr float diagonalCos = 0.70710678f;
constexpr float maxAngledError = 2.0f; // projected inches, only for newly eligible beams
constexpr int minWallSize = 45; // PROS relative size (0–400), experimental
constexpr bool tooSmallForWall(int32_t size) {
    // Unknown size (-1) or a failed size query must not veto a valid range.
    return size >= 0 && size < minWallSize;
}
static_assert(tooSmallForWall(0) && tooSmallForWall(44) && !tooSmallForWall(45));
static_assert(!tooSmallForWall(-1) && !tooSmallForWall(PROS_ERR));

// The dominant beam component spans cos(45 degrees) through 1. Increase
// measurement SD continuously to 2x at the diagonal, after outlier testing.
constexpr float angleNoiseScale(float cosine) {
    if (cosine >= fullTrustCos) return 1.0f;
    if (cosine <= diagonalCos) return 2.0f;
    return 1.0f + (fullTrustCos - cosine) / (fullTrustCos - diagonalCos);
}
static_assert(angleNoiseScale(1) == 1 && angleNoiseScale(fullTrustCos) == 1);
static_assert(angleNoiseScale(0.866f) > 1 && angleNoiseScale(0.866f) < angleNoiseScale(diagonalCos));
static_assert(angleNoiseScale(diagonalCos) == 2);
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
pros::Mutex snapshotLock;
ekf::Diagnostics latest;
static_assert(sensorCount == std::size(latest.sensors));

float est[2], var[2] = {pStart, pStart}, fix[2]; // x/y estimate, its variance, total correction
lemlib::Pose last(1e6, 1e6, 0);                  // far away so the first step seeds
} // namespace

unsigned ekf::revision() { return poseRevision.load(); }
ekf::Applied ekf::applied() { return {appliedX.load(), appliedY.load(), enabled.load()}; }

ekf::Diagnostics ekf::diagnostics() {
    snapshotLock.take();
    auto result = latest;
    snapshotLock.give();
    return result;
}

void ekf::update(bool correct) {
    Diagnostics frame;
    for (int i = 0; i < sensorCount; i++) {
        auto& reading = frame.sensors[i];
        auto* dev = distSensors[i].dev;
        reading.mm = dev->get();
        reading.size = dev->get_object_size();
        reading.confidence = dev->get_confidence();
    }
    frame.tick = pros::millis();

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

    // Correct only the dominant axis when its wall is unambiguous.
    char used[sensorCount + 1] = {};
    for (int i = 0; i < sensorCount; i++) used[i] = '-';
    bool changed = false;
    for (int i = 0; i < sensorCount; i++) {
        const Sensor& s = distSensors[i];
        auto& reading = frame.sensors[i];
        float range = reading.mm / 25.4f + s.along;
        float ang = (pose.theta + s.angle) * toRad;
        float beam[2] = {std::sin(ang), std::cos(ang)};  // 0 deg = +y, clockwise
        float right[2] = {beam[1], -beam[0]};
        int a = std::abs(beam[0]) > std::abs(beam[1]) ? 0 : 1; // axis this beam measures
        int o = 1 - a;
        // skip if the beam would reach the side wall first (corners)
        float expected = (std::copysign(wall, beam[a]) - est[a] - s.side * right[a]) / beam[a];
        float sideWall = std::abs(beam[o]) > 1e-3f
            ? (std::copysign(wall, beam[o]) - est[o] - s.side * right[o]) / beam[o] : 1e9f;
        // Both displayed distances start at the sensor face, even on skipped updates.
        reading.expected = std::min(expected, sideWall) - s.along;
        if (!std::isfinite(reading.expected)) reading.expected = -1;
        if (!(turn < maxTurn)) { reading.status = "turn"; continue; }
        if (reading.mm == 9999) { reading.status = "no_return"; continue; }
        if (reading.mm == PROS_ERR || reading.mm < 0) { reading.status = "error"; continue; }
        if (reading.mm < 20 || reading.mm > 2000) { reading.status = "range"; continue; }
        if (std::abs(d[0] * beam[0] + d[1] * beam[1]) > maxAlong) {
            reading.status = "motion";
            continue;
        }
        if (expected <= s.along || sideWall < expected + 4) { reading.status = "corner"; continue; }

        // sensor noise, more when far or off square
        float sd = 0.5f + 0.04f * range + (2 + 0.02f * range) * std::abs(beam[o]);
        float innov = (expected - range) * beam[a];
        const float cosine = std::abs(beam[a]);
        // Lower trust must not widen the original three-sigma rejection gate.
        if (innov * innov > gate * gate * (var[a] + sd * sd) ||
            (cosine < fullTrustCos && std::abs(innov) > maxAngledError)) {
            reading.status = "outlier";
            used[i] = std::tolower(s.tag);
            continue;
        }

        if (tooSmallForWall(reading.size)) {
            reading.status = "small";
            used[i] = std::tolower(s.tag);
            continue;
        }
        sd *= angleNoiseScale(cosine);
        float k = var[a] / (var[a] + sd * sd);
        reading.status = a == 0 ? "used_x" : "used_y";
        reading.gain = k;
        est[a] += k * innov;
        fix[a] += k * innov;
        var[a] = std::max(pMin, var[a] * (1 - k));
        used[i] = s.tag;
        changed = true;
    }

    ++poseRevision;
    if (correct && enabled.load() && changed) {
        // Lifetime totals survive filter reseeds. Only count actual pose writes.
        chassis.setPose(est[0], est[1], pose.theta);
        appliedX = appliedX.load() + (est[0] - pose.x);
        appliedY = appliedY.load() + (est[1] - pose.y);
        last.x = est[0], last.y = est[1];
    }
    frame.sdX = std::sqrt(var[0]);
    frame.sdY = std::sqrt(var[1]);
    snapshotLock.take();
    latest = frame;
    snapshotLock.give();
    ++poseRevision;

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
