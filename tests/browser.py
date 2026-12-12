"""Exercise the actual editor in an empty Claude configuration directory."""
import json
import re
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def exercise(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(10000)
    page.goto(url)
    loc = page.locator
    click = lambda label: page.get_by_role("button", name=label, exact=True).first.click()
    expect(loc("#termBody")).to_contain_text("Opus")
    assert "#" not in page.url
    if "--screenshots" in sys.argv:
        page.screenshot(path="docs/editor.png")
    rows = loc(".srow")
    rows.first.locator(".handle").drag_to(rows.nth(1))
    expect(rows.first.locator(".title")).to_have_text("Meters")
    click("Undo")
    expect(rows.first.locator(".title")).to_have_text("Info row 1")
    chips = rows.first.locator(".chip")
    title = chips.nth(1).get_attribute("title")
    chips.nth(1).drag_to(chips.first, target_position={"x": 4, "y": 8})
    expect(chips.first).to_have_attribute("title", title)
    click("Undo")
    click("Redo")
    expect(chips.first).to_have_attribute("title", title)
    click("Revert")
    click("Meters & bars")
    loc(".bar-style").last.click()
    expect(loc(".bar-style").last).to_have_class(re.compile("on"))
    width = loc('input[aria-label="Bar width (cells)"]')
    width.press("End")
    expect(width).to_have_value("40")
    click("Status colours")
    loc(".hex").first.fill("#336699")
    click("Claude Code theme")
    loc('[aria-label="claude HEX"]').fill("#abcd12")
    click("Terminal & font")
    loc('input[list="fontList"]').fill("Courier New")
    expect(loc("#termBody")).to_have_css("font-family", re.compile("Courier New"))
    loc("#sampleSel").select_option("busy")
    expect(loc("#termBody")).to_contain_text("92%")
    loc("#colsRange").press("Home")
    expect(loc("#colsVal")).to_have_text("40")
    click("Save as…")
    loc("#dlgInput").fill("Ocean")
    loc("#dlgOk").click()
    expect(loc("#toasts")).to_contain_text("Saved")
    click("Apply")
    expect(loc("#statusPill")).to_have_text("Applied")
    saved = json.loads((Path(root)/"appearance-manager-data/config.json").read_text())
    assert saved["terminal"]["fontFace"] == "Courier New"
    assert saved["theme"]["overrides"]["claude"] == "#abcd12"
    assert "#336699" in saved["statusline"]["colors"].values()
    with page.expect_download() as download:
        click("Export")
    loc("#fileInput").set_input_files({"name":"theme.json","mimeType":"application/json","buffer":download.value.path().read_bytes()})
    expect(loc("#toasts")).to_contain_text("Imported")
    click("Themes & presets")
    expect(loc(".theme-card")).to_have_count(9)
    click("Load")
    loc("#colsRange").press("End")
    loc("#sampleSel").select_option("fresh")
    expect(loc("#termBody")).to_contain_text("Thinking OFF")
    if "--screenshots" in sys.argv:
        loc("#toasts .toast").first.wait_for(state="hidden",timeout=15000)
        page.screenshot(path="docs/presets.png")
    click("Duplicate")
    loc("#dlgInput").fill("Copy")
    loc("#dlgOk").click()
    expect(loc(".theme-card")).to_have_count(10)
    card = loc(".theme-card").filter(has_text="Editing now")
    card.get_by_text("Rename",exact=True).click()
    loc("#dlgInput").fill("Renamed copy")
    loc("#dlgOk").click()
    expect(card).to_contain_text("Renamed copy")
    card.get_by_text("Delete",exact=True).click()
    loc("#dlgOk").click()
    expect(loc(".theme-card")).to_have_count(9)
    click("Restore defaults")
    loc("#dlgOk").click()
    expect(loc("#statusPill")).to_have_text("Applied")
    click("Undo apply")
    loc("#dlgOk").click()
    expect(loc("#themeName")).to_have_value("Ocean")
    click("Help & support")
    expect(loc("#editor")).to_contain_text("Installation")
    page.set_viewport_size({"width": 760, "height": 900})
    assert loc("#applyBtn").is_visible()
    assert not errors, errors
    click("Close the manager")


with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
    env = dict(os.environ, CLAUDE_CONFIG_DIR=root, LOCALAPPDATA=str(Path(root)/"local"))
    if os.name == "nt":
        install = ["cmd.exe", "/d", "/c", "install.cmd"]
        start = ["cmd.exe", "/d", "/c", "start.cmd"]
    else:
        install = ["sh", "install.sh"]
        start = ["sh", "start.sh"]
    subprocess.run([*install,"install"],env=env,check=True)
    child = subprocess.Popen([*start,"--no-open"],env=env,stdout=subprocess.PIPE,text=True)
    try:
        url = child.stdout.readline().strip()
        assert url.startswith("http://127.0.0.1:")
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport={"width":1600,"height":1000}))
            assert child.wait(timeout=10) == 0
            subprocess.run([*install,"uninstall"],env=env,check=True)
            assert not (Path(root)/"appearance-manager-data/app").exists()
            print("Platform launcher and Chromium editor workflow passed")
        finally:
            browser.close()
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
