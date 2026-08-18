"""
Regression test for a real bug found this session: Phase 8 added
Dataset.uploaded_by to an existing model, but Base.metadata.create_all()
only creates tables that don't exist yet — it never alters a table
that already exists. Any database file created before that column
existed would 500 on the very first /analysis call ("no such column:
datasets.uploaded_by"). Fixed with a small lightweight-migration step
in init_db(). This test builds exactly that "old" database on disk
and confirms init_db() upgrades it in place.
"""

from sqlalchemy import create_engine, inspect, text


def test_init_db_adds_missing_column_to_existing_table(
    test_env, monkeypatch
):
    import app.db as db_mod

    old_engine = create_engine(
        f"sqlite:///{test_env['tmp_path'] / 'pre_phase8.db'}",
        connect_args={"check_same_thread": False},
    )

    # Build the "datasets" table exactly as it looked before Phase 8
    # added uploaded_by — deliberately not going through the model,
    # since the model already has the new column.
    with old_engine.begin() as connection:
        connection.execute(
            text(
                """
                CREATE TABLE datasets (
                    id INTEGER PRIMARY KEY,
                    dataset_id VARCHAR UNIQUE NOT NULL,
                    branch_id INTEGER,
                    filename VARCHAR NOT NULL,
                    uploaded_at DATETIME NOT NULL,
                    source_row_count INTEGER,
                    total_columns INTEGER,
                    quality_score FLOAT,
                    status VARCHAR NOT NULL
                )
                """
            )
        )
        connection.execute(
            text(
                "INSERT INTO datasets "
                "(dataset_id, filename, uploaded_at, status) "
                "VALUES ('pre-existing', 'old.csv', "
                "'2026-01-01T00:00:00', 'analyzed')"
            )
        )

    monkeypatch.setattr(db_mod, "engine", old_engine)

    inspector_before = inspect(old_engine)
    columns_before = {
        c["name"] for c in inspector_before.get_columns("datasets")
    }
    assert "uploaded_by" not in columns_before, (
        "test setup must reproduce the pre-Phase-8 schema"
    )

    db_mod._apply_lightweight_migrations()

    inspector_after = inspect(old_engine)
    columns_after = {
        c["name"] for c in inspector_after.get_columns("datasets")
    }
    assert "uploaded_by" in columns_after

    with old_engine.begin() as connection:
        row = connection.execute(
            text(
                "SELECT uploaded_by FROM datasets "
                "WHERE dataset_id = 'pre-existing'"
            )
        ).first()

    assert row is not None
    assert row[0] is None, (
        "a pre-existing row must get NULL for the new column, not "
        "an error or a fabricated value"
    )
