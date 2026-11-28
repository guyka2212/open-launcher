-- Full-text search over games (title, short description, tag names).
-- Kept in sync by triggers; queried by the API's search service.
CREATE VIRTUAL TABLE `games_fts` USING fts5(
  game_id UNINDEXED,
  title,
  short_description,
  tags,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `games_fts_ai` AFTER INSERT ON `games` BEGIN
  INSERT INTO games_fts (game_id, title, short_description, tags)
  VALUES (new.id, new.title, new.short_description, '');
END;
--> statement-breakpoint
CREATE TRIGGER `games_fts_au` AFTER UPDATE OF title, short_description ON `games` BEGIN
  UPDATE games_fts SET title = new.title, short_description = new.short_description
  WHERE game_id = new.id;
END;
--> statement-breakpoint
CREATE TRIGGER `games_fts_ad` AFTER DELETE ON `games` BEGIN
  DELETE FROM games_fts WHERE game_id = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `game_tags_fts_ai` AFTER INSERT ON `game_tags` BEGIN
  UPDATE games_fts SET tags = (
    SELECT coalesce(group_concat(t.name, ' '), '')
    FROM game_tags gt JOIN tags t ON t.id = gt.tag_id
    WHERE gt.game_id = new.game_id
  ) WHERE game_id = new.game_id;
END;
--> statement-breakpoint
CREATE TRIGGER `game_tags_fts_ad` AFTER DELETE ON `game_tags` BEGIN
  UPDATE games_fts SET tags = (
    SELECT coalesce(group_concat(t.name, ' '), '')
    FROM game_tags gt JOIN tags t ON t.id = gt.tag_id
    WHERE gt.game_id = old.game_id
  ) WHERE game_id = old.game_id;
END;
