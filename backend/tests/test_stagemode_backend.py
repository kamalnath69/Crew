"""Comprehensive backend tests for StageMode."""
import time
from datetime import datetime, timezone, timedelta
from conftest import BASE_URL, auth_headers


# ---------- Health & Auth ----------
class TestHealth:
    def test_root(self, api):
        r = api.get(f"{BASE_URL}/api/")
        assert r.status_code == 200
        assert r.json().get("status") == "ok"


class TestAuth:
    def test_login_max(self, max_session):
        assert "token" in max_session
        assert max_session["user"]["email"] == "max@demo.app"
        # wins is seeded at 12 but can grow as stage lifecycle tests run
        assert max_session["user"]["wins"] >= 12
        assert max_session["user"]["tier"] == "Elite"

    def test_login_invalid(self, api):
        r = api.post(f"{BASE_URL}/api/auth/login", json={"email": "max@demo.app", "password": "wrong"})
        assert r.status_code == 401

    def test_me(self, api, max_session):
        r = api.get(f"{BASE_URL}/api/auth/me", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        assert r.json()["email"] == "max@demo.app"

    def test_me_no_token(self, api):
        r = api.get(f"{BASE_URL}/api/auth/me")
        assert r.status_code == 401

    def test_register_and_dup(self, api):
        ts = int(time.time())
        body = {"email": f"TEST_user{ts}@demo.app", "password": "Test@12345",
                "name": "Test", "username": f"TEST_user{ts}"}
        r = api.post(f"{BASE_URL}/api/auth/register", json=body)
        assert r.status_code == 200, r.text
        assert "token" in r.json()
        # duplicate
        r2 = api.post(f"{BASE_URL}/api/auth/register", json=body)
        assert r2.status_code == 400


# ---------- Users ----------
class TestUsers:
    def test_search(self, api, max_session):
        r = api.get(f"{BASE_URL}/api/users/search?q=luna", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        assert any(u["email"] == "luna@demo.app" for u in r.json())

    def test_get_user(self, api, max_session, luna_session):
        luna_id = luna_session["user"]["user_id"]
        r = api.get(f"{BASE_URL}/api/users/{luna_id}", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        assert r.json()["user_id"] == luna_id
        assert "is_following" in r.json()


# ---------- Crew ----------
class TestCrew:
    def test_follow_unfollow(self, api, max_session, sam_session):
        sam_id = sam_session["user"]["user_id"]
        h = auth_headers(max_session["token"])
        # capture initial crew count
        before = api.get(f"{BASE_URL}/api/users/{sam_id}", headers=h).json()
        c0 = before["crew_count"]
        # follow
        r = api.post(f"{BASE_URL}/api/crew/follow", json={"user_id": sam_id}, headers=h)
        assert r.status_code == 200
        after = api.get(f"{BASE_URL}/api/users/{sam_id}", headers=h).json()
        assert after["crew_count"] == c0 + 1
        # unfollow
        r2 = api.post(f"{BASE_URL}/api/crew/unfollow", json={"user_id": sam_id}, headers=h)
        assert r2.status_code == 200
        again = api.get(f"{BASE_URL}/api/users/{sam_id}", headers=h).json()
        assert again["crew_count"] == c0


# ---------- Posts ----------
class TestPosts:
    def test_feed(self, api, max_session):
        r = api.get(f"{BASE_URL}/api/posts/feed", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        posts = r.json()
        assert len(posts) > 0
        assert "reaction_counts" in posts[0]
        assert "author" in posts[0]
        assert "hashtags" in posts[0]
        assert "share_count" in posts[0]

    def test_react_changes_points(self, api, max_session, sam_session):
        h_max = auth_headers(max_session["token"])
        h_sam = auth_headers(sam_session["token"])
        # max creates a post
        r = api.post(f"{BASE_URL}/api/posts", json={"media_url": "https://x/y.jpg", "caption": "TEST_post", "type": "post"}, headers=h_max)
        assert r.status_code == 200
        post_id = r.json()["post_id"]
        # max points before sam reacts
        max_id = max_session["user"]["user_id"]
        before = api.get(f"{BASE_URL}/api/users/{max_id}", headers=h_sam).json()
        # sam reacts beast_mode (+10)
        rr = api.post(f"{BASE_URL}/api/posts/{post_id}/react", json={"reaction": "beast_mode"}, headers=h_sam)
        assert rr.status_code == 200
        assert rr.json()["reaction_counts"]["beast_mode"] >= 1
        after = api.get(f"{BASE_URL}/api/users/{max_id}", headers=h_sam).json()
        assert after["points"] == before["points"] + 10

    def test_create_post_validation_and_share(self, api, max_session):
        h = auth_headers(max_session["token"])
        bad = api.post(
            f"{BASE_URL}/api/posts",
            json={"media_url": "not-a-url", "caption": "bad", "type": "post"},
            headers=h,
        )
        assert bad.status_code == 400

        created = api.post(
            f"{BASE_URL}/api/posts",
            json={
                "media_url": "https://example.com/test.jpg",
                "caption": "Training day #strength #stage",
                "type": "post",
            },
            headers=h,
        )
        assert created.status_code == 200, created.text
        payload = created.json()
        assert payload["hashtags"] == ["strength", "stage"]
        share = api.post(f"{BASE_URL}/api/posts/{payload['post_id']}/share", headers=h)
        assert share.status_code == 200
        assert share.json()["share_count"] >= 1


# ---------- Metrics & Workouts ----------
class TestMetricsWorkouts:
    def test_metric_crud(self, api, sam_session):
        h = auth_headers(sam_session["token"])
        r = api.post(f"{BASE_URL}/api/metrics", json={"weight_kg": 70.5, "note": "TEST_metric"}, headers=h)
        assert r.status_code == 200
        m = r.json()
        assert m["weight_kg"] == 70.5
        # GET
        rl = api.get(f"{BASE_URL}/api/metrics", headers=h)
        assert rl.status_code == 200
        assert any(x["metric_id"] == m["metric_id"] for x in rl.json())

    def test_workout_crud(self, api, sam_session):
        h = auth_headers(sam_session["token"])
        r = api.post(f"{BASE_URL}/api/workouts",
                     json={"name": "TEST_workout", "exercises": [{"name": "squat", "sets": 5, "reps": 5, "weight": 100}],
                           "duration_min": 45, "calories": 300, "note": ""}, headers=h)
        assert r.status_code == 200
        w = r.json()
        assert w["name"] == "TEST_workout"
        rl = api.get(f"{BASE_URL}/api/workouts", headers=h)
        assert any(x["workout_id"] == w["workout_id"] for x in rl.json())


# ---------- Stage Mode full lifecycle ----------
class TestStageLifecycle:
    def test_full_cycle(self, api, max_session, luna_session, sam_session):
        h_max = auth_headers(max_session["token"])
        h_luna = auth_headers(luna_session["token"])
        h_sam = auth_headers(sam_session["token"])
        luna_id = luna_session["user"]["user_id"]
        max_id = max_session["user"]["user_id"]

        # 1) max invites luna
        scheduled = (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat()
        r = api.post(f"{BASE_URL}/api/stage/invite",
                     json={"opponent_id": luna_id, "scheduled_at": scheduled, "category": "Posing", "duration_min": 5},
                     headers=h_max)
        assert r.status_code == 200, r.text
        stage = r.json()
        stage_id = stage["stage_id"]
        assert stage["status"] == "pending"

        # 2) luna accepts
        r2 = api.post(f"{BASE_URL}/api/stage/{stage_id}/respond", json={"accept": True}, headers=h_luna)
        assert r2.status_code == 200
        assert r2.json()["status"] in ("accepted", "live")

        # 3) max start-now
        r3 = api.post(f"{BASE_URL}/api/stage/{stage_id}/start-now", headers=h_max)
        assert r3.status_code == 200
        assert r3.json()["status"] == "live"

        # 4) sam rates both
        r4a = api.post(f"{BASE_URL}/api/stage/{stage_id}/rate",
                       json={"target_user_id": max_id, "score": 9}, headers=h_sam)
        assert r4a.status_code == 200, r4a.text
        r4b = api.post(f"{BASE_URL}/api/stage/{stage_id}/rate",
                       json={"target_user_id": luna_id, "score": 6}, headers=h_sam)
        assert r4b.status_code == 200

        # competitor cannot rate
        r4c = api.post(f"{BASE_URL}/api/stage/{stage_id}/rate",
                       json={"target_user_id": luna_id, "score": 10}, headers=h_max)
        assert r4c.status_code == 400

        # capture wins before
        max_before = api.get(f"{BASE_URL}/api/users/{max_id}", headers=h_max).json()["wins"]

        # 5) end
        r5 = api.post(f"{BASE_URL}/api/stage/{stage_id}/end", headers=h_max)
        assert r5.status_code == 200
        ended = r5.json()
        assert ended["status"] == "ended"
        assert ended["winner_id"] == max_id

        # 6) winner.wins incremented
        max_after = api.get(f"{BASE_URL}/api/users/{max_id}", headers=h_max).json()["wins"]
        assert max_after == max_before + 1

    def test_stage_live_feed(self, api, max_session):
        r = api.get(f"{BASE_URL}/api/stage/live", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        assert isinstance(r.json(), list)


# ---------- Chats ----------
class TestChats:
    def test_list_dm_seeded(self, api, max_session):
        r = api.get(f"{BASE_URL}/api/chats", headers=auth_headers(max_session["token"]))
        assert r.status_code == 200
        chats = r.json()
        assert len(chats) >= 1
        assert any(c["type"] == "dm" for c in chats)

    def test_dm_send_and_unread(self, api, max_session, luna_session):
        h_max = auth_headers(max_session["token"])
        h_luna = auth_headers(luna_session["token"])
        luna_id = luna_session["user"]["user_id"]
        # create DM
        r = api.post(f"{BASE_URL}/api/chats", json={"type": "dm", "participant_ids": [luna_id]}, headers=h_max)
        assert r.status_code == 200
        chat_id = r.json()["chat_id"]
        # max sends
        r2 = api.post(f"{BASE_URL}/api/chats/{chat_id}/messages", json={"text": "TEST_hello"}, headers=h_max)
        assert r2.status_code == 200
        # luna sees unread > 0
        chats = api.get(f"{BASE_URL}/api/chats", headers=h_luna).json()
        target = next((c for c in chats if c["chat_id"] == chat_id), None)
        assert target is not None
        assert target["unread_count"] >= 1
        # luna fetches messages → marks read
        rm = api.get(f"{BASE_URL}/api/chats/{chat_id}/messages", headers=h_luna)
        assert rm.status_code == 200
        chats2 = api.get(f"{BASE_URL}/api/chats", headers=h_luna).json()
        target2 = next((c for c in chats2 if c["chat_id"] == chat_id), None)
        assert target2["unread_count"] == 0

    def test_group_chat(self, api, max_session, luna_session, sam_session):
        h_max = auth_headers(max_session["token"])
        r = api.post(f"{BASE_URL}/api/chats", json={
            "type": "group",
            "participant_ids": [luna_session["user"]["user_id"], sam_session["user"]["user_id"]],
            "name": "TEST_Group"
        }, headers=h_max)
        assert r.status_code == 200
        c = r.json()
        assert c["type"] == "group"
        assert len(c["participants"]) == 3


# ---------- Communities ----------
class TestCommunities:
    def test_list_join_post_react_leave(self, api, sam_session, max_session):
        h_sam = auth_headers(sam_session["token"])
        h_max = auth_headers(max_session["token"])
        # list
        r = api.get(f"{BASE_URL}/api/communities", headers=h_sam)
        assert r.status_code == 200
        coms = r.json()
        assert len(coms) >= 1
        cid = coms[0]["community_id"]
        # get
        rg = api.get(f"{BASE_URL}/api/communities/{cid}", headers=h_sam)
        assert rg.status_code == 200
        # join (sam may not be member)
        rj = api.post(f"{BASE_URL}/api/communities/{cid}/join", headers=h_sam)
        assert rj.status_code == 200
        assert rj.json()["is_member"] is True
        # post
        rp = api.post(f"{BASE_URL}/api/communities/{cid}/posts",
                      json={"media_url": "https://x/y.jpg", "caption": "TEST_com_post", "type": "post"}, headers=h_sam)
        assert rp.status_code == 200
        post_id = rp.json()["post_id"]
        # list community posts
        rl = api.get(f"{BASE_URL}/api/communities/{cid}/posts", headers=h_sam)
        assert rl.status_code == 200
        assert any(p["post_id"] == post_id for p in rl.json())
        # react (max reacts on sam's community post)
        rr = api.post(f"{BASE_URL}/api/posts/{post_id}/react", json={"reaction": "fire"}, headers=h_max)
        assert rr.status_code == 200
        # leave
        rv = api.post(f"{BASE_URL}/api/communities/{cid}/leave", headers=h_sam)
        assert rv.status_code == 200
        assert rv.json()["is_member"] is False

    def test_post_to_community_requires_membership(self, api, sam_session):
        h = auth_headers(sam_session["token"])
        coms = api.get(f"{BASE_URL}/api/communities", headers=h).json()
        # find one where sam is not member; if none, leave first
        target = next((c for c in coms if not c.get("is_member")), None)
        if not target:
            # leave first one
            cid = coms[0]["community_id"]
            api.post(f"{BASE_URL}/api/communities/{cid}/leave", headers=h)
            target = api.get(f"{BASE_URL}/api/communities/{cid}", headers=h).json()
        r = api.post(f"{BASE_URL}/api/communities/{target['community_id']}/posts",
                     json={"media_url": "x", "caption": "no", "type": "post"}, headers=h)
        assert r.status_code == 403
