import ipaddress
import os
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch

import setup


class SetupTests(unittest.TestCase):
    def test_local_conflict(self):
        with socket.socket() as busy:
            busy.bind(("127.0.0.1", 0))
            with self.assertRaises(OSError):
                setup.check_port(*busy.getsockname())
        setup.check_port("127.0.0.1", 0)

    def test_dns(self):
        ip = ipaddress.IPv4Address("192.0.2.1")
        rows = [(None, None, None, None, (str(ip), 0))]
        with patch.object(socket, "getaddrinfo", return_value=rows):
            setup.check_dns("chat.example.com", ip)
            rows.append((None, None, None, None, ("::1", 0)))
            with self.assertRaises(ValueError):
                setup.check_dns("chat.example.com", ip)

    def test_protect_install(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(os, "chown"):
            self.addCleanup(os.chdir, os.getcwd())
            os.chdir(tmp)
            values = setup.settings("chat.example.com", True)
            setup.initialize(values)
            with self.assertRaises(FileExistsError):
                setup.initialize(setup.settings("other.example.com", False))
            self.assertIn(values["SECRET"], Path(".env").read_text())
            Path("data/chats.enc").touch()
            with self.assertRaises(ValueError):
                setup.initialize(values)
