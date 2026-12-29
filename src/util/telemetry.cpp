#include "main.h"
#include "pros/apix.h"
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
    float rawX, rawY;
    ekf::Diagnostics diagnostics;
};

// Only the persistent worker touches the buffer, even if PROS deletes the
// autonomous task at the end of a period. No SD calls in the sampling loop.
Sample samples[capacity];
enum class State { idle, preparing, practice, match, waitingForDriver, driving, finishing, exporting };
size_t retained = 0;
std::atomic<State> state{State::idle};
std::atomic<unsigned> pendingResets{0};
// The active route is the only writer. The sampler checks the revision so a
// reset can't split a pose read from its accumulated translation. Neither task waits.
std::atomic<unsigned> revision{0};
std::atomic<float> correctionX{0}, correctionY{0};
uint32_t started;
ekf::Applied baseline;
pros::Task* worker;

void transition(State from, State to) {
    state.compare_exchange_strong(from, to);
}

void begin(State mode) {
    State expected = State::idle;
    if (!worker || !state.compare_exchange_strong(expected, State::preparing)) {
        ui::log("Replay skipped: recorder busy");
        return;
    }
    pendingResets = 0;
    revision = 0;
    correctionX = correctionY = 0;
    unsigned version;
    do {
        version = ekf::revision();
        baseline = ekf::applied();
    } while ((version & 1) || version != ekf::revision());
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

constexpr char header[] = "elapsed_ms,x_in,y_in,theta_deg,front_mm,right_mm,back_mm,left_mm,reset_mask,reset_dx_in,reset_dy_in,raw_x_in,raw_y_in,ekf_enabled,ekf_tick_ms,ekf_sd_x_in,ekf_sd_y_in,ekf_front_status,ekf_front_mm,ekf_front_expected_in,ekf_front_gain,ekf_front_size,ekf_front_confidence,ekf_right_status,ekf_right_mm,ekf_right_expected_in,ekf_right_gain,ekf_right_size,ekf_right_confidence,ekf_left_status,ekf_left_mm,ekf_left_expected_in,ekf_left_gain,ekf_left_size,ekf_left_confidence\n";

bool writeRow(FILE* file, const Sample& s) {
    const auto& d = s.diagnostics;
    char line[640];
    int used = snprintf(line, sizeof line, "%lu,%.5f,%.5f,%.5f,%ld,%ld,%ld,%ld,%u,%.5f,%.5f,%.5f,%.5f,%d,%lu,%.4f,%.4f",
                   (unsigned long)s.ms, s.x, s.y, s.theta, (long)s.front,
                   (long)s.right, (long)s.back, (long)s.left, s.resetMask,
                   s.resetDx, s.resetDy, s.rawX, s.rawY, int(baseline.enabled),
                   (unsigned long)d.tick, d.sdX, d.sdY);
    if (used < 0 || used >= int(sizeof line)) return false;
    for (const auto& r : d.sensors) {
        int n = snprintf(line + used, sizeof line - used, ",%s,%ld,%.4f,%.6f,%ld,%ld",
                         r.status, (long)r.mm, r.expected, r.gain, (long)r.size, (long)r.confidence);
        if (n < 0 || used + n >= int(sizeof line) - 1) return false;
        used += n;
    }
    line[used++] = '\n';
    return fwrite(line, 1, used, file) == size_t(used);
}

void sendUsb() {
    // Send plain text to the Windows user port, then restore PROS multiplexing.
    fflush(stdout);
    pros::c::serctl(SERCTL_DISABLE_COBS, nullptr);
    printf("\n@ROUTE_BEGIN,%u\n%s", (unsigned)retained, header);
    fflush(stdout);
    bool ok = true;
    for (size_t i = 0; i < retained; ++i) {
        if (pros::competition::is_connected() || !writeRow(stdout, samples[i])) {
            ok = false;
            break;
        }
        fflush(stdout);
        pros::delay(5);
    }
    printf("@ROUTE_%s,%u\n", ok ? "END" : "ABORT", (unsigned)retained);
    fflush(stdout);
    pros::c::serctl(SERCTL_ENABLE_COBS, nullptr);
    ui::log(ok ? "USB sent. Check receiver." : "USB interrupted. Retry export.");
}

void save(size_t count) {
    if (!count || !pros::usd::is_installed()) {
        ui::log(count ? "Replay in RAM: Tools > USB EXPORT" : "Replay skipped: no valid pose");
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
    bool ok = fputs(header, file) >= 0;
    for (size_t i = 0; ok && i < count; ++i) ok = writeRow(file, samples[i]);
    if (fflush(file) != 0 || ferror(file)) ok = false;
    if (fclose(file) != 0) ok = false;
    if (ok) ui::log("Saved %s (%u samples)", path, (unsigned)count);
    else ui::log("Replay SD write failed: %s", path);
}

void record() {
    while (true) {
        // A period change can kill the caller between setting state and notifying us.
        pros::Task::notify_take(true, 100);
        const State current = state.load();
        if (current == State::idle || current == State::preparing) continue;
        if (current == State::exporting) {
            sendUsb();
            state = State::idle;
            continue;
        }
        uint32_t wake = pros::millis();
        size_t count = 0;
        bool full = false;
        unsigned mask = 0;
        float lastX = 0, lastY = 0;
        float originX = 0, originY = 0;
        do {
            const uint32_t ms = pros::millis() - started;
            if (count == capacity) {
                full = true;
            } else if (!count || ms > samples[count - 1].ms) {
                const unsigned version = revision.load();
                mask |= pendingResets.exchange(0);
                const unsigned filterVersion = ekf::revision();
                const auto p = chassis.getPose();
                const auto applied = ekf::applied();
                const auto diagnostics = ekf::diagnostics();
                // A touchscreen test can enable corrections just after recording starts.
                baseline.enabled = baseline.enabled || applied.enabled;
                const float dx = correctionX.load(), dy = correctionY.load();
                if (!(version & 1) && version == revision.load() &&
                    !(filterVersion & 1) && filterVersion == ekf::revision() &&
                    std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.theta)) {
                    // Undo translations only. A new field start reanchors both tracks.
                    const float ux = p.x - dx - (applied.x - baseline.x);
                    const float uy = p.y - dy - (applied.y - baseline.y);
                    if (count && ms - samples[count-1].ms <= 50 &&
                        std::hypot(ux + originX - samples[count-1].rawX,
                                   uy + originY - samples[count-1].rawY) > 4) {
                        originX = p.x - ux;
                        originY = p.y - uy;
                    }
                    samples[count++] = {ms, p.x, p.y, p.theta, frontDistance.get(),
                                        rightDistance.get(), -1 /* no rear sensor */, leftDistance.get(), mask,
                                        dx - lastX, dy - lastY, ux + originX, uy + originY, diagnostics};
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
        retained = count;
        save(count);
        state = State::idle;
    }
}
} // namespace

const char* exportUsb() {
    State expected = State::idle;
    if (!worker || !state.compare_exchange_strong(expected, State::preparing))
        return "Recorder busy. Try again when idle.";
    if (!retained) {
        state = State::idle;
        return "No run in RAM. Record a test first.";
    }
    state = State::exporting;
    worker->notify();
    return "USB export requested";
}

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
// save when auton ends. a controller timed run counts as connected and never reaches driver
void startMatch() { begin(State::practice); }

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
