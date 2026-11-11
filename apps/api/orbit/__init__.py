"""ORBIT — AI-powered data reliability and controlled remediation."""

import warnings

__version__ = "0.1.0"

# DuckDB nudges towards its relational API for Arrow output; we deliberately use the DB-API
# cursor so result sets are fully consumed (DuckDB 2 refuses new work on a connection with an
# unfinished result). The extra copy is negligible at batch sizes used here.
warnings.filterwarnings("ignore", message="Arrow output on a DB-API result")
