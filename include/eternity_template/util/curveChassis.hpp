#pragma once

#include "lemlib/api.hpp"
#include <functional>
#include <initializer_list>
#include <type_traits>
#include <utility>

// a max drive power (0-127) that changes during a motion. make one with speedCurve() or endCurve().
struct SpeedCurve {
    std::function<float(float)> fn; // distance in inches -> max power
    bool fromTarget = false;        // false: distance is inches travelled. true: inches left to the target

    SpeedCurve() = default;
    SpeedCurve(std::function<float(float)> f, bool fromTarget) : fn(std::move(f)), fromTarget(fromTarget) {}
    // lets a plain lambda be passed as a curve; it gets inches travelled
    template <typename F, typename = std::enable_if_t<std::is_invocable_r_v<float, F&, float>>>
    SpeedCurve(F f) : fn(std::move(f)) {}

    explicit operator bool() const { return static_cast<bool>(fn); }
    float operator()(float travelledIn, float leftIn) const { return fn(fromTarget ? leftIn : travelledIn); }
};

// curve measured from the START of the move: {inches travelled, max power} points.
// power is linearly interpolated between points and held flat before the first / after the last.
//   speedCurve({{0, 127}, {12, 127}, {20, 60}})  ->  full power for 12 in, ramp down to 60 by 20 in
SpeedCurve speedCurve(std::initializer_list<std::pair<float, float>> points);

// curve measured from the END of the move: {inches left to the target, max power} points.
// use this for "slow down near the target": it works the same wherever the move started from.
//   endCurve({{14, 127}, {8, 30}, {4, 15}})  ->  full power until 14 in away, 30 by 8 in away,
//                                                 15 from 4 in away to the target
// "inches left" is the straight-line distance from the robot's centre to the target point, so if
// something stops the robot short (a goal, a pin) it never reaches 0: start the slow part earlier.
SpeedCurve endCurve(std::initializer_list<std::pair<float, float>> points);

// lemlib::Chassis plus a moveToPose whose speed cap follows a curve instead of one fixed maxSpeed.
// every normal lemlib motion still works on it unchanged.
class CurveChassis : public lemlib::Chassis {
    public:
        using lemlib::Chassis::Chassis;

        // same motion as lemlib's moveToPose (same carrot point, settling and exit conditions),
        // except the max speed each loop comes from the curve. params.maxSpeed is ignored.
        //
        //   chassis.moveToPoseCurve(-46, -24, 180, 1500, {.lead = 0.48, .minSpeed = 50},
        //                           speedCurve({{0, 127}, {12, 127}, {20, 60}}), false);
        //
        // to slow down by distance left instead:  endCurve({{14, 127}, {8, 30}, {4, 15}})
        // a lambda works too (it gets inches travelled):  [](float d) { return d < 15 ? 127 : 60; }
        void moveToPoseCurve(float x, float y, float theta, int timeout, lemlib::MoveToPoseParams params,
                             SpeedCurve curve, bool async = true);

        // same motion as lemlib's moveToPoint, with the max speed taken from the curve. params.maxSpeed is ignored.
        //
        //   chassis.moveToPointCurve(-26, -19.5, 2500, {}, speedCurve({{0, 50}, {14, 50}, {21, 20}}), false);
        void moveToPointCurve(float x, float y, int timeout, lemlib::MoveToPointParams params, SpeedCurve curve,
                              bool async = true);
};
