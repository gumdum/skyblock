"""Tests for the Skyblock say helper (run: python3 -m unittest discover -s infrastructure/server/herald)."""

import io
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import skyblock_say as say  # noqa: E402


def shown(command):
    prefix = "tellraw @a "
    assert command.startswith(prefix)
    return json.loads(command[len(prefix):])["rawtext"][0]["text"]


class Result:
    def __init__(self, returncode):
        self.returncode = returncode


class TellrawTests(unittest.TestCase):
    def test_line_reads_name_discord_in_colour(self):
        command = say.tellraw(json.dumps({"name": "Pat", "text": "hi everyone"}))
        self.assertEqual(shown(command), "§9[Pat discord]§r hi everyone")
        self.assertNotIn("\n", command)

    def test_colour_codes_newlines_and_quotes_cannot_escape(self):
        command = say.tellraw(json.dumps({"name": "§cAdmin\n", "text": 'x"}]} \n/op Pat §kboo'}))
        self.assertEqual(shown(command), '§9[Admin discord]§r x"}]} /op Pat boo')
        self.assertNotIn("\n", command)
        self.assertTrue(command.isascii())

    def test_lengths_are_capped(self):
        text = shown(say.tellraw(json.dumps({"name": "N" * 80, "text": "t" * 500})))
        self.assertLessEqual(len(text), len("§9[] discord]§r ") + say.NAME_MAX + say.TEXT_MAX)

    def test_bad_input_is_refused(self):
        for raw in ["", "not json", "[]", json.dumps({"name": "Pat"}), json.dumps({"name": "", "text": "x"}),
                    json.dumps({"name": 5, "text": "x"}), json.dumps({"name": "Pat", "text": "\n\t"})]:
            self.assertIsNone(say.tellraw(raw), raw)


class MainTests(unittest.TestCase):
    def setUp(self):
        os.environ["SKYBLOCK_SAY_CONTAINER"] = "bedrock"
        os.environ["SKYBLOCK_SAY_USER"] = "1000:1000"

    def tearDown(self):
        os.environ.pop("SKYBLOCK_SAY_CONTAINER", None)
        os.environ.pop("SKYBLOCK_SAY_USER", None)

    def run_main(self, raw, returncode=0):
        calls, out = [], io.BytesIO()

        def run(args, **kwargs):
            calls.append(args)
            return Result(returncode)

        code = say.main(stdin=io.BytesIO(raw), stdout=out, run=run)
        return code, out.getvalue(), calls

    def test_sends_exactly_one_tellraw_through_podman(self):
        code, out, calls = self.run_main(b'{"name":"Pat","text":"hello"}\n')
        self.assertEqual((code, out), (0, b"ok\n"))
        self.assertEqual(calls[0][:6], ["podman", "exec", "--user", "1000:1000", "bedrock", "send-command"])
        self.assertEqual(len(calls[0]), 7)
        self.assertEqual(shown(calls[0][6]), "§9[Pat discord]§r hello")

    def test_refused_input_never_reaches_the_console(self):
        code, out, calls = self.run_main(b"garbage\n")
        self.assertEqual((code, out, calls), (1, b"error\n", []))
        code, out, calls = self.run_main(b'{"name":"Pat","text":"' + b"x" * 5000 + b'"}\n')
        self.assertEqual((out, calls), (b"error\n", []))

    def test_missing_or_odd_container_setting_is_refused(self):
        for container in ["", "-x", "a b"]:
            os.environ["SKYBLOCK_SAY_CONTAINER"] = container
            self.assertEqual(self.run_main(b'{"name":"Pat","text":"hello"}\n')[1:], (b"error\n", []))

    def test_console_failure_answers_error(self):
        self.assertEqual(self.run_main(b'{"name":"Pat","text":"hello"}\n', returncode=1)[1], b"error\n")


if __name__ == "__main__":
    unittest.main()
