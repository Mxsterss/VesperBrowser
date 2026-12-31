"""Minimal Marionette test client for disposable profiles, standard library only."""
import json
import os
import socket
import sys
import time


class Driver:
    def __init__(self, port=None, timeout=30):
        self.socket = socket.create_connection(('127.0.0.1', int(port or os.environ.get('TEST_PORT',2859))), timeout)
        self.stream = self.socket.makefile('rb')
        self.counter = 0
        self.ready = self.read()
        if self.ready.get('marionetteProtocol') != 3:
            raise OSError('Expected a Marionette 3 connection')
        self.session = self.command('WebDriver:NewSession', {'capabilities': {'alwaysMatch': {'acceptInsecureCerts': False}}})

    def read(self):
        n = b''
        while (part := self.stream.read(1)) != b':':
            if not part or len(n) > 10:
                raise OSError('Connection closed')
            n += part
        return json.loads(self.stream.read(int(n)))

    def command(self, name, data=None):
        self.counter += 1
        raw = json.dumps([0,self.counter,name,data or {}], ensure_ascii=False).encode()
        self.socket.sendall(str(len(raw)).encode() + b':' + raw)
        while True:
            kind, seq, error, result = self.read()
            if kind == 1 and seq == self.counter:
                if error:
                    raise RuntimeError(error)
                return result

    def run(self, script, *args, content=False, wait=False):
        self.command('Marionette:SetContext', {'value':'content' if content else 'chrome'})
        return self.command('WebDriver:Execute' + ('Async' if wait else '') + 'Script',
                            {'script':script,'args':list(args),'newSandbox':True,'filename':'vesper-test.js','line':1})['value']

    def until(self, expression, timeout=12, **opts):
        deadline = time.monotonic() + timeout
        while True:
            result = self.run('return ('+expression+')', **opts)
            if result:
                return result
            if time.monotonic() > deadline:
                raise TimeoutError(expression)
            time.sleep(.08)

    def close(self):
        try:
            self.command('WebDriver:DeleteSession')
        finally:
            self.stream.close()
            self.socket.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        try:
            self.close()
        except (OSError, RuntimeError):
            # Keep the original assertion or timeout if the test lost its
            # browser while running. Cleanup must not hide that failure.
            if exc[0] is None:
                raise


if __name__ == '__main__':
    with Driver() as browser:
        print(json.dumps(browser.run(sys.stdin.read(), content='--content' in sys.argv, wait='--async' in sys.argv),
                         ensure_ascii=False))
