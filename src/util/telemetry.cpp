#include "main.h"
#include <cmath>
#include <cstdio>

namespace routeLog {
namespace {
constexpr uint32_t periodMs = 10;
constexpr size_t capacity = 120000 / periodMs + 1;
struct Sample {
    uint32_t ms;
    float x, y, theta;
    int32_t front, right, back, left;
    unsigned resetMask;
    float resetDx, resetDy;
};

// Only the persistent worker touches the buffer, even if PROS deletes the
// autonomous task at the end of a period. No SD calls in the sampling loop.
Sample samples[capacity];
enum class State { idle, practice, match, waitingForDriver, driving, finishing };
std::atomic<State> state{State::idle};
std::atomic<unsigned> pendingResets{0};
// The active route is the only writer. The sampler checks the revision so a
// reset can't split a pose read from its accumulated translation. Neither task waits.
std::atomic<unsigned> revision{0};
std::atomic<float> correctionX{0}, correctionY{0};
uint32_t started;
pros::Task* worker;

void transition(State from, State to) {
    state.compare_exchange_strong(from, to);
}

void begin(State mode) {
    if (!worker || state != State::idle) {
        ui::log("Replay skipped: recorder busy");
        return;
    }
    pendingResets = 0;
    revision = 0;
    correctionX = correctionY = 0;
    started = pros::millis();
    state = mode;
    worker->notify();
}

FILE* openRun(char (&path)[32]) {
    static unsigned next = 1;
    while (next <= 99999) {
        snprintf(path, sizeof path, "/usd/run%05u.csv", next++);
        if (FILE* existing = fopen(path, "r")) {
            fclose(existing);
            continue;
        }
        return fopen(path, "w");
    }
    return nullptr;
}

void save(size_t count) {
    if (!count || !pros::usd::is_installed()) {
        ui::log("Replay skipped: %s", count ? "no SD card" : "no valid pose");
        return;
    }
    char path[32];
    FILE* file = openRun(path);
    if (!file) {
        ui::log("Replay: cannot create SD file");
        return;
    }
    // Batch the post-run writes even on a stream that defaults to line buffering.
    static char block[8192];
    setvbuf(file, block, _IOFBF, sizeof block);
    bool ok = fprintf(file, "elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm,reset_mask,reset_dx_in,reset_dy_in\n") > 0;
    for (size_t i = 0; ok && i < count; ++i) {
        const Sample& s = samples[i];
        ok = fprintf(file, "%lu,%.5f,%.5f,%.5f,%ld,%ld,%ld,%ld,%u,%.5f,%.5f\n",
                     (unsigned long)s.ms, s.x, s.y, s.theta, (long)s.front,
                     (long)s.right, (long)s.back, (long)s.left, s.resetMask,
                     s.resetDx, s.resetDy) > 0;
    }
    if (fflush(file) != 0 || ferror(file)) ok = false;
    if (fclose(file) != 0) ok = false;
    if (ok) ui::log("Saved %s (%u samples)", path, (unsigned)count);
    else ui::log("Replay SD write failed: %s", path);
}

void record() {
    while (true) {
        // A period change can kill the caller between setting state and notifying us.
        pros::Task::notify_take(true, 100);
        if (state == State::idle) continue;
        uint32_t wake = pros::millis();
        size_t count = 0;
        bool full = false;
        unsigned mask = 0;
        float lastX = 0, lastY = 0;
        do {
            const uint32_t ms = pros::millis() - started;
            if (count == capacity) {
                full = true;
            } else if (!count || ms > samples[count - 1].ms) {
                const unsigned version = revision.load();
                mask |= pendingResets.exchange(0);
                const auto p = chassis.getPose();
                const float dx = correctionX.load(), dy = correctionY.load();
                if (!(version & 1) && version == revision.load() &&
                    std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.theta)) {
                    samples[count++] = {ms, p.x, p.y, p.theta, frontDistance.get(),
                                        rightDistance.get(), backDistance.get(), leftDistance.get(), mask,
                                        dx - lastX, dy - lastY};
                    lastX = dx;
                    lastY = dy;
                    mask = 0;
                }
            }
            // Skip missed ticks instead of reading a burst of stale samples.
            const uint32_t now = pros::millis();
            if (now - wake >= periodMs) wake = now;
            pros::Task::delay_until(&wake, periodMs);
        } while (state == State::practice || state == State::match ||
                 (count < capacity && pendingResets.load() != 0));
        // A disable between autonomous and driver is not the end of the match.
        // Unplugging after an autonomous-only test also releases its buffer.
        while (state != State::finishing) {
            if (state == State::waitingForDriver && !pros::competition::is_connected())
                transition(State::waitingForDriver, State::finishing);
            pros::delay(100);
        }
        if (full) ui::log("Replay truncated: RAM buffer full");
        save(count);
        state = State::idle;
    }
}
} // namespace

void markReset(unsigned sources) {
    const State current = state.load();
    if (current == State::practice || current == State::match) pendingResets.fetch_or(sources);
}

void applyReset(float x, float y, float heading, unsigned sources) {
    const State current = state.load();
    if (current != State::practice && current != State::match) {
        chassis.setPose(x, y, heading);
        return;
    }
    ++revision;
    const auto before = chassis.getPose();
    chassis.setPose(x, y, heading);
    if (std::isfinite(x - before.x) && std::isfinite(y - before.y)) {
        correctionX = correctionX.load() + (x - before.x);
        correctionY = correctionY.load() + (y - before.y);
    }
    pendingResets.fetch_or(sources);
    ++revision;
}

void init() {
    static pros::Task task(record, TASK_PRIORITY_DEFAULT - 1, TASK_STACK_DEPTH_DEFAULT, "route log");
    worker = &task;
}

void start() { begin(State::practice); }
void startMatch() { begin(pros::competition::is_connected() ? State::match : State::practice); }

void finish() {
    transition(State::practice, State::finishing);
    transition(State::match, State::waitingForDriver);
}

void driverStarted() {
    const State next = pros::competition::is_connected() ? State::driving : State::finishing;
    transition(State::match, next); // field switched directly from autonomous
    transition(State::waitingForDriver, next);
}

void disabled() {
    finish();
    transition(State::driving, State::finishing);
}
}

void printPose(const char *label) {
    lemlib::Pose p = chassis.getPose();
    printf("%-22s x: %7.2f   y: %7.2f   theta: %7.2f\n", label, p.x, p.y, p.theta);
}
