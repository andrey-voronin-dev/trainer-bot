"""After a deploy the Telegram webview must load the new build: index.html is revalidated
on every open, hashed assets are cached for good."""
from fastapi.testclient import TestClient
from starlette.applications import Starlette
from starlette.routing import Mount

from api.main import WebAppFiles


def _client(tmp_path) -> TestClient:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text('<script src="/assets/index-abc.js"></script>')
    (tmp_path / "assets" / "index-abc.js").write_text("1")
    app = Starlette(routes=[Mount("/", WebAppFiles(directory=tmp_path, html=True))])
    return TestClient(app)


def test_index_is_revalidated(tmp_path):
    client = _client(tmp_path)
    for url in ("/", "/index.html"):
        response = client.get(url)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache"


def test_hashed_assets_are_kept(tmp_path):
    response = _client(tmp_path).get("/assets/index-abc.js")
    assert response.status_code == 200
    assert "immutable" in response.headers["cache-control"]


def test_not_modified_keeps_the_header(tmp_path):
    client = _client(tmp_path)
    etag = client.get("/").headers["etag"]
    response = client.get("/", headers={"If-None-Match": etag})
    assert response.status_code == 304
    assert response.headers["cache-control"] == "no-cache"
