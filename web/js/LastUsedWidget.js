/** Shared copyable, read-only "Last used" display for numeric SBL nodes. */

export function addLastUsedWidget(node, sourceName) {
    const source = node.widgets?.find((entry) => entry.name === sourceName);
    if (!source || node.__sblLastUsedInstalled) return false;
    node.__sblLastUsedInstalled = true;
    node.properties ??= {};

    const row = document.createElement("div");
    Object.assign(row.style, {
        display: "flex", alignItems: "center", gap: "7px",
        width: "100%", height: "28px", padding: "0 6px", boxSizing: "border-box",
    });
    const label = document.createElement("span");
    label.textContent = "Last used";
    Object.assign(label.style, {
        color: "var(--base-foreground, #ddd)", fontSize: "12px", whiteSpace: "nowrap",
    });
    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.spellcheck = false;
    input.title = "The number submitted in the last queued run. Click to select, then Ctrl+C to copy.";
    Object.assign(input.style, {
        flex: "1 1 0", minWidth: "0", width: "100%", height: "23px",
        padding: "2px 5px", boxSizing: "border-box", borderRadius: "4px",
        background: "var(--secondary-background, #252525)",
        color: "var(--base-foreground, #e0e0e0)",
        border: "1px solid var(--border-default, #666)",
        fontFamily: "monospace", fontSize: "12px", cursor: "text",
    });
    input.addEventListener("focus", () => input.select());
    input.addEventListener("click", () => input.select());
    row.append(label, input);

    const display = (value) => {
        input.value = value == null || value === "" ? "(not run yet)" : String(value);
        node.setDirtyCanvas?.(true, true);
    };

    const widget = node.addDOMWidget("sbl_last_used", "custom", row, {
        serialize: false,
        hideOnZoom: false,
        getMinHeight: () => 28,
        getMaxHeight: () => 28,
        getValue: () => input.value,
        setValue: (value) => display(value),
    });
    widget.serialize = false;
    widget.options = { ...widget.options, serialize: false };

    const refresh = () => display(node.properties?.sblLastUsed);
    refresh();

    // graphToPrompt calls serializeValue after all before-queue controls have
    // run. Capture that actual prompt value rather than the possibly changed
    // widget value left by "randomize after generate".
    let queuedValue;
    const oldSerializeValue = source.serializeValue;
    source.serializeValue = async function (...args) {
        const value = oldSerializeValue ? await oldSerializeValue.apply(this, args) : this.value;
        queuedValue = value;
        return value;
    };

    // The source widget appears before the core seed control and our custom
    // Random Number control, so afterQueued still sees the submitted value.
    const oldAfterQueued = source.afterQueued;
    source.afterQueued = function (...args) {
        const result = oldAfterQueued?.apply(this, args);
        const slot = node.inputs?.findIndex((entry) => entry.widget?.name === sourceName) ?? -1;
        const linked = slot >= 0 && (node.isInputConnected?.(slot) ?? node.inputs[slot].link != null);
        // Linked values may override the local widget at execution time; do
        // not mistakenly claim that the local value was used instead.
        const used = linked ? "(connected input)" : queuedValue ?? source.value;
        node.properties.sblLastUsed = String(used);
        display(used);
        queuedValue = undefined;
        return result;
    };

    const previousConfigure = node.onConfigure;
    node.onConfigure = function (...args) {
        const result = previousConfigure?.apply(this, args);
        refresh();
        return result;
    };
    return true;
}
