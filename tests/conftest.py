import pytest
from fastapi.testclient import TestClient

from backend.config import Config
from backend.main import create_app


@pytest.fixture()
def app(tmp_path):
    return create_app(Config(db_path=tmp_path / "test.db"))


@pytest.fixture()
def client(app):
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def conn(app):
    with app.state.db.session() as c:
        yield c


@pytest.fixture()
def stub_llm():
    """Base URL of a stand-in OpenAI-compatible server that supports streaming."""
    from tests.llm_stub import start_stub
    server, url = start_stub()
    yield url
    server.shutdown()
