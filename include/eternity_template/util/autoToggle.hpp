#pragma once

#include <cstdint>

bool toggleSeesColor(const char* color);
void toggleUntil(const char* color, std::uint32_t timeoutMs = 1000);
void testingConsistency();
