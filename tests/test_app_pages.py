"""Tests for the pages of the case-based interface (coda.app.pages)."""

import re

import pytest
from fastapi.testclient import TestClient

from coda.app import pages, server
from coda.config import reload_settings

# The settings the pages read, at their defaults. They are set rather than
# cleared so that a developer's .env file cannot change them.
PAGE_ENV_DEFAULTS = {
    "CODA_APP__UI_LANGUAGE": "en",
    "CODA_APP__SHOW_COD_RESULT": "true",
    "CODA_STORAGE__ENABLED": "false",
}


@pytest.fixture
def client(monkeypatch):
    for name, value in PAGE_ENV_DEFAULTS.items():
        monkeypatch.setenv(name, value)
    reload_settings()
    yield TestClient(server.app)
    monkeypatch.undo()
    reload_settings()


def test_cases_page_is_served(client):
    response = client.get("/app/cases")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert "<h1>Cases</h1>" in response.text
    assert '<html lang="en" dir="ltr">' in response.text
    assert 'data-show-cod-result="true"' in response.text


@pytest.mark.parametrize("path", ["/app/cases", "/app/cases/some-case",
                                  "/app/cases/new",
                                  "/app/cases/some-case/edit"])
def test_pages_keep_the_onboarding_consent_gate(client, monkeypatch, path):
    monkeypatch.setenv("CODA_APP__ONBOARDING_NOTICE__VERSION", "2027-01")
    reload_settings()
    page = client.get(path).text
    # The gate runs in the head, before any script that reads case data
    gate = page.index('localStorage.getItem("codaConsent")')
    assert gate < page.index("<body")
    assert 'var version = "2027-01";' in page
    assert 'location.replace("/")' in page


def test_page_scripts_read_no_case_data_without_consent(client):
    for name in ("cases.js", "case.js"):
        script = client.get(f"/static/app/{name}").text
        assert "if (consented) load();" in script
        assert script.count("load();") == 1
    form = client.get("/static/app/case-form.js").text
    assert form.rstrip().endswith("if (consented) start();")
    assert form.count("start();") == 1


def test_app_root_leads_to_the_cases_page(client):
    response = client.get("/app", follow_redirects=False)
    assert response.status_code in (302, 307)
    assert response.headers["location"] == "/app/cases"


def test_case_page_is_served_for_any_case_id(client):
    # The page reads the case itself, so an unknown ID still gets the page
    response = client.get("/app/cases/2026-12-16_100205_acf5beff_g0")
    assert response.status_code == 200
    assert 'data-case-id="2026-12-16_100205_acf5beff_g0"' in response.text
    assert "Case overview" in response.text


def test_case_id_is_escaped_in_the_page(client):
    response = client.get('/app/cases/"><img src=x onerror=alert(1)>')
    assert response.status_code == 200
    assert "<img src=x" not in response.text


def test_page_assets_are_served(client):
    for name in ("app.css", "themes.css"):
        assert client.get(f"/static/app/{name}").status_code == 200
    for name in ("cases.js", "case.js", "case-form.js", "format.js",
                 "theme.js"):
        script = client.get(f"/static/app/{name}")
        assert script.status_code == 200
        assert "javascript" in script.headers["content-type"]


def test_layout_takes_colors_and_fonts_from_the_styles_only(client):
    # A style is switched by themes.css alone, so app.css may name no color
    # and no font family of its own
    layout = client.get("/static/app/app.css").text
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b", layout)
    assert not re.search(r"font-family:(?!\s*var\()", layout)
    styles = client.get("/static/app/themes.css").text
    assert ':root[data-style="brand"]' in styles


def test_pages_carry_the_brand_logo_and_icon(client):
    page = client.get("/app/cases").text
    # Inline, so the pages need no image files
    assert '<link rel="icon" href="data:image/svg+xml,' in page
    assert '<svg class="site-logo"' in page
    assert 'aria-label="CODA"' in page
    assert '<option value="brand">CODA brand</option>' in page
    # Each style shows either the name or the logo
    styles = client.get("/static/app/themes.css").text
    assert styles.count("--site-logo:") == 2
    assert styles.count("--site-name-text:") == 2


def test_current_interface_is_still_served_at_the_root(client):
    response = client.get("/")
    assert response.status_code == 200
    assert "/static/app/" not in response.text


def test_page_follows_the_deployment_settings(client, monkeypatch):
    monkeypatch.setenv("CODA_APP__UI_LANGUAGE", "ar")
    monkeypatch.setenv("CODA_APP__SHOW_COD_RESULT", "false")
    reload_settings()
    response = client.get("/app/cases")
    assert '<html lang="ar" dir="rtl">' in response.text
    assert 'data-show-cod-result="false"' in response.text


def test_page_text_is_escaped():
    template = pages.templates.from_string("{{ value }}")
    assert template.render(value="<b>") == "&lt;b&gt;"


@pytest.fixture
def storing(client, monkeypatch):
    monkeypatch.setenv("CODA_STORAGE__ENABLED", "true")
    reload_settings()
    return client


def test_new_case_page_is_not_taken_for_a_case(storing):
    response = storing.get("/app/cases/new")
    assert response.status_code == 200
    assert "<h1>New case</h1>" in response.text
    assert 'data-case-id=""' in response.text
    assert "Create case" in response.text
    assert "/static/app/case-form.js" in response.text


def test_new_case_page_suggests_the_deployment_cohort(storing, monkeypatch):
    monkeypatch.setenv("CODA_INFERENCE__CHAMPS_PROMPTED__COHORT", "adult")
    reload_settings()
    page = storing.get("/app/cases/new").text
    assert 'data-default-cohort="adult"' in page


def test_edit_page_is_the_form_for_one_case(storing):
    response = storing.get("/app/cases/2026-12-16_100205_acf5beff/edit")
    assert response.status_code == 200
    assert "<h1>Edit case</h1>" in response.text
    assert 'data-case-id="2026-12-16_100205_acf5beff"' in response.text
    assert "Save changes" in response.text
    assert 'href="/app/cases/2026-12-16_100205_acf5beff"' in response.text


def test_case_id_is_escaped_in_the_edit_page(storing):
    response = storing.get('/app/cases/"><img src=x>/edit')
    assert response.status_code == 200
    assert "<img src=x" not in response.text


def test_new_case_leads_to_the_form_where_cases_are_stored(storing):
    page = storing.get("/app/cases").text
    assert '<a class="btn btn-primary" href="/app/cases/new">' in page
    overview = storing.get("/app/cases/some-case").text
    assert 'data-storage-enabled="true"' in overview
    assert 'href="/app/cases/some-case/edit"' in overview


def test_cases_cannot_be_created_or_edited_without_storage(client):
    page = client.get("/app/cases").text
    assert 'href="/app/cases/new"' not in page
    assert "This server does not store cases" in page
    overview = client.get("/app/cases/some-case").text
    assert 'data-storage-enabled="false"' in overview
    for path in ("/app/cases/new", "/app/cases/some-case/edit"):
        form = client.get(path).text
        assert 'role="alert">This server does not store cases' in form
        assert "/static/app/case-form.js" not in form
