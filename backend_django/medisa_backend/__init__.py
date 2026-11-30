try:
    import pymysql

    if getattr(pymysql, "version_info", (0,)) < (2, 2, 1):
        pymysql.version_info = (2, 2, 1, "final", 0)
    pymysql.install_as_MySQLdb()
except ImportError:
    pass
