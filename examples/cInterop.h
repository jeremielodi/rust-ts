#pragma once
#include <stdint.h>
#include <stddef.h>

size_t strlen(const char *text);
int32_t apply_once(int32_t value, int32_t (*callback)(int32_t));
