import { app } from "../../scripts/app.js";
import { addLastUsedWidget } from "./LastUsedWidget.js";

const NODE_TYPE = "SBL_RandomNumber";
const BUTTON_NAME = "🎲 Randomize";
const MODES = new Set(["Fixed", "Increment", "Decrement", "Randomize"]);

function widget(node, name) {
    return node.widgets?.find((item) => item.name === name);
}

function isConnected(node, name) {
    const index = node.inputs?.findIndex((input) => input.widget?.name === name);
    return index >= 0 && (node.isInputConnected?.(index) ?? node.inputs[index].link != null);
}

function grid(node) {
    // The browser cannot read an upstream link's run-time value. Avoid drawing
    // from stale local bounds when any range-setting widget is connected.
    if (["min", "max", "precision"].some((name) => isConnected(node, name))) return null;
    const minimum = Number(widget(node, "min")?.value);
    const maximum = Number(widget(node, "max")?.value);
    const precision = Number(widget(node, "precision")?.value);
    if (![minimum, maximum, precision].every(Number.isFinite) ||
            minimum > maximum || !Number.isInteger(precision) || precision < 0 || precision > 4) {
        return null;
    }

    const scale = 10 ** precision;
    // Avoid losing an inclusive endpoint to floating-point multiplication,
    // e.g. an exact 0.29 displaying as 28.999999999999996 ticks.
    function tickBoundary(value, upper) {
        let scaled = value * scale;
        const nearest = Math.round(scaled);
        const tolerance = Math.max(1e-9, Math.abs(scaled) * Number.EPSILON * 2);
        if (Math.abs(scaled - nearest) <= tolerance) scaled = nearest;
        return upper ? Math.floor(scaled) : Math.ceil(scaled);
    }
    const low = tickBoundary(minimum, false);
    const high = tickBoundary(maximum, true);
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || low > high) return null;
    return { low, high, scale, precision };
}

function quantizeTicks(value, settings) {
    const scaled = Number(value) * settings.scale;
    const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
    return Math.max(settings.low, Math.min(settings.high, Number.isFinite(rounded) ? rounded : settings.low));
}

function asValue(tick, settings) {
    return Number((tick / settings.scale).toFixed(settings.precision));
}

function setNumber(node, value, settings = grid(node)) {
    const target = widget(node, "number");
    if (!target || !settings || isConnected(node, "number")) return false;
    const newValue = asValue(quantizeTicks(value, settings), settings);
    target.value = newValue;
    target.callback?.call(target, newValue);
    node.setDirtyCanvas?.(true, true);
    return true;
}

function randomNumber(settings) {
    // Every value on the 10^-precision grid has the same sampling probability.
    const tick = settings.low + Math.floor(Math.random() * (settings.high - settings.low + 1));
    return asValue(tick, settings);
}

function modeOf(node) {
    const mode = widget(node, "control_after_generate")?.value;
    return MODES.has(mode) ? mode : "Fixed";
}

function updateButton(node) {
    const button = widget(node, BUTTON_NAME);
    if (!button) return;
    const enabled = !isConnected(node, "number") && grid(node) !== null;
    button.disabled = !enabled;
    button.options = { ...button.options, serialize: false, disabled: !enabled };
    button.tooltip = enabled
        ? "Draw another value now, within Min and Max at the selected Precision."
        : "Requires valid Min, Max and Precision fields and an unconnected Number input.";
    button.options.tooltip = button.tooltip;
    node.setDirtyCanvas?.(true, true);
}

function syncGrid(node) {
    // Min and Max are FLOAT widgets declared with four-decimal support in
    // Python. Match their display and editing precision to the dropdown at
    // runtime, just like Number, without restricting saved higher-precision
    // values before the node's widgets have finished loading.
    const places = Number(widget(node, "precision")?.value);
    if (Number.isInteger(places) && places >= 0 && places <= 4) {
        const scale = 10 ** places;
        const step = 1 / scale;
        for (const name of ["min", "max"]) {
            const field = widget(node, name);
            if (!field) continue;
            field.options = {
                ...field.options,
                precision: places,
                round: step,
                step2: step,
                step: step * 10,
            };
            if (!isConnected(node, name) && Number.isFinite(Number(field.value))) {
                const raw = Number(field.value) * scale;
                const rounded = Math.sign(raw) * Math.round(Math.abs(raw));
                // Assign directly. Calling field.callback here would re-enter
                // syncGrid through the callback wrapper installed below.
                field.value = Number((rounded / scale).toFixed(places));
            }
        }
    }
    const settings = grid(node);
    const number = widget(node, "number");
    if (settings && number) {
        const step = 1 / settings.scale;
        number.options = {
            ...number.options,
            min: asValue(settings.low, settings),
            max: asValue(settings.high, settings),
            precision: settings.precision,
            round: step,
            step2: step,
            step: step * 10,
        };
        setNumber(node, number.value, settings);
    }
    updateButton(node);
}

function advanceNumber(node) {
    const mode = modeOf(node);
    if (mode === "Fixed" || isConnected(node, "number")) return;
    const settings = grid(node);
    const number = widget(node, "number");
    if (!settings || !number) return;

    if (mode === "Randomize") {
        setNumber(node, randomNumber(settings), settings);
    } else {
        const current = quantizeTicks(number.value, settings);
        const next = mode === "Increment"
            ? Math.min(settings.high, current + 1)
            : Math.max(settings.low, current - 1);
        setNumber(node, asValue(next, settings), settings);
    }
}

function install(node) {
    if (node.__sblRandomNumberInstalled) return true;
    const number = widget(node, "number");
    const control = widget(node, "control_after_generate");
    if (!number || !control || !widget(node, "precision") ||
            !widget(node, "min") || !widget(node, "max")) return false;
    node.__sblRandomNumberInstalled = true;

    for (const [name, label] of Object.entries({
        min: "Min", max: "Max", precision: "Precision", number: "Number",
        control_after_generate: "Control after generate",
    })) {
        widget(node, name).label = label;
    }

    // The control is a real, saved COMBO field, so the exact four modes and
    // the selected mode survive save/reload without relying on private APIs.
    // This hook updates the *next* queued value, after the current prompt has
    // already taken its snapshot, matching ComfyUI's seed control convention.
    const previousAfterQueued = control.afterQueued;
    control.afterQueued = function (...args) {
        const result = previousAfterQueued?.apply(this, args);
        advanceNumber(node);
        return result;
    };

    for (const name of ["min", "max", "precision", "control_after_generate"]) {
        const field = widget(node, name);
        const previousCallback = field.callback;
        field.callback = function (...args) {
            const result = previousCallback?.apply(this, args);
            syncGrid(node);
            return result;
        };
    }

    for (const eventName of ["onConnectionsChange", "onConfigure"]) {
        const previous = node[eventName];
        node[eventName] = function (...args) {
            const result = previous?.apply(this, args);
            // A connection may not be committed until the graph callback exits.
            setTimeout(() => syncGrid(node), 0);
            return result;
        };
    }

    const button = node.addWidget("button", BUTTON_NAME, null, () => {
        if (isConnected(node, "number")) return;
        const settings = grid(node);
        if (settings) setNumber(node, randomNumber(settings), settings);
    });
    // The button is UI-only, while all five actual inputs are persisted.
    button.serialize = false;
    button.options = { ...button.options, serialize: false };
    addLastUsedWidget(node, "number");
    syncGrid(node);

    const minimum = node.computeSize?.();
    if (minimum && node.size && node.setSize) {
        node.setSize([Math.max(node.size[0], minimum[0]), Math.max(node.size[1], minimum[1])]);
    }
    return true;
}

function installSoon(node, remaining = 8) {
    if (node.type !== NODE_TYPE || install(node)) return;
    if (remaining > 0) setTimeout(() => installSoon(node, remaining - 1), 50);
}

function visit(graph) {
    for (const node of graph?.nodes ?? graph?._nodes ?? []) {
        if (node.type === NODE_TYPE) installSoon(node);
        if (node.subgraph) visit(node.subgraph);
    }
}

app.registerExtension({
    name: "SBL.RandomNumberNode",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_TYPE) return;
        const originalCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function (...args) {
            const result = originalCreated?.apply(this, args);
            setTimeout(() => installSoon(this), 0);
            return result;
        };
    },
    nodeCreated(node) {
        if (node.type === NODE_TYPE) installSoon(node);
    },
    afterConfigureGraph() {
        visit(app.rootGraph ?? app.graph);
    },
});
