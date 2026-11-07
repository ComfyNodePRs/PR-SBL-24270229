"""Precision-aware numeric value for ComfyUI workflows.

The browser-side control updates ``number`` after a generation has been queued.
The backend deliberately never draws a random value of its own so the number
shown in the editor is the number delivered to downstream nodes.
"""

from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP
import math


class RandomNumberNode:
    DESCRIPTION = (
        "Output a bounded number with 0 to 4 decimal places as both FLOAT and "
        "INT. Use the Randomize button for an immediate draw, or choose Fixed, "
        "Increment, Decrement, or Randomize for subsequent generations."
    )
    OUTPUT_TOOLTIPS = (
        "The selected number, rounded to the chosen decimal precision.",
        "The same number converted to an integer (fractional part truncated toward zero).",
    )

    @classmethod
    def INPUT_TYPES(cls):
        bound_options = {"min": -1_000_000_000, "max": 1_000_000_000,
                         "step": 0.0001, "round": 0.0001}
        return {
            "required": {
                "min": ("FLOAT", {**bound_options, "default": 0.0,
                    "tooltip": "Inclusive lower bound. Must be at most Max; values are sampled on the selected precision grid."}),
                "max": ("FLOAT", {**bound_options, "default": 100.0,
                    "tooltip": "Inclusive upper bound. Must be at least Min; values are sampled on the selected precision grid."}),
                "precision": (["0", "1", "2", "3", "4"], {
                    "default": "0", "tooltip": "Decimal places: 0 produces whole numbers; 1 to 4 allow fractional results."}),
                "number": ("FLOAT", {
                    "default": 0.0, **bound_options,
                    "tooltip": "Current number. Edit it in Fixed mode, or use Randomize to choose a new one immediately."}),
                "control_after_generate": (["Fixed", "Increment", "Decrement", "Randomize"], {
                    "default": "Fixed",
                    "tooltip": "After each queued generation: leave Number unchanged, advance one precision step, step back, or draw a new value."}),
            }
        }

    RETURN_TYPES = ("FLOAT", "INT")
    RETURN_NAMES = ("float", "integer")
    FUNCTION = "process"
    CATEGORY = "SBL"

    def process(self, min, max, precision, number, control_after_generate="Fixed"):
        places = int(precision)
        if places not in range(5):
            raise ValueError("Precision must be between 0 and 4.")
        if not all(math.isfinite(value) for value in (min, max, number)):
            raise ValueError("Min, Max, and Number must be finite.")
        if min > max:
            raise ValueError("Min must not exceed Max.")

        scale = Decimal(10) ** places
        low_tick = int((Decimal(str(min)) * scale).to_integral_value(rounding=ROUND_CEILING))
        high_tick = int((Decimal(str(max)) * scale).to_integral_value(rounding=ROUND_FLOOR))
        if low_tick > high_tick:
            raise ValueError("The range has no value at the chosen precision.")

        tick = int((Decimal(str(number)) * scale).to_integral_value(rounding=ROUND_HALF_UP))
        tick = low_tick if tick < low_tick else high_tick if tick > high_tick else tick
        value = float(Decimal(tick) / scale)
        return (value, int(value))
