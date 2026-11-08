-- Applied on every startup by migrate() (src/db/migrate.ts). Every statement
-- must be idempotent: this runs against an already-populated database.
-- Statements are split on semicolons at end of line, so don't put one
-- mid-line inside a statement.

-- Inventory tables, unchanged from the original Python ComicTracker so an
-- existing database is picked up as-is. `series.title` is globally unique;
-- `books` holds one row per physical copy, so the number of copies of an
-- issue is COUNT(*) over its (series_fk, issue) rows.
CREATE TABLE IF NOT EXISTS `series` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `title` varchar(64) NOT NULL,
  `publisher` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `title` (`title`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `books` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `series_fk` int(11) NOT NULL,
  `issue` int(11) NOT NULL,
  `box` char(1) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `series_fk` (`series_fk`),
  CONSTRAINT `books_ibfk_1` FOREIGN KEY (`series_fk`) REFERENCES `series` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `username` varchar(64) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `is_admin` tinyint(1) NOT NULL DEFAULT 0,
  `last_login_at` datetime NULL DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Bootstrap: if no admin exists yet, promote the earliest-created account so
-- there's always at least one user who can reach the Admin page. (MariaDB
-- won't let an UPDATE select from its own target table directly, hence the
-- derived tables.)
UPDATE `users` SET `is_admin` = 1
WHERE `id` = (SELECT `id` FROM (SELECT `id` FROM `users` ORDER BY `created_at` ASC, `id` ASC LIMIT 1) AS first_user)
  AND (SELECT COUNT(*) FROM (SELECT `id` FROM `users` WHERE `is_admin` = 1) AS admins) = 0;

-- Matches express-mysql-session's expected shape, so session storage goes
-- through the same migrate() path as everything else instead of relying on
-- its own createDatabaseTable option.
CREATE TABLE IF NOT EXISTS `sessions` (
  `session_id` varchar(128) COLLATE utf8mb4_bin NOT NULL,
  `expires` int(11) unsigned NOT NULL,
  `data` mediumtext COLLATE utf8mb4_bin,
  PRIMARY KEY (`session_id`)
) ENGINE=InnoDB;
