#!/usr/bin/env python3
"""Host assertions plus actual loopback listeners checking firmware codec bytes."""
from pathlib import Path
import os, socket, struct, subprocess, tempfile
root = Path(__file__).resolve().parents[1]
openssl = Path(os.environ.get('OPENSSL_PREFIX', '/opt/homebrew/opt/openssl@3'))
flags = ['-I'+str(openssl/'include'), '-L'+str(openssl/'lib')] if openssl.exists() else []
with tempfile.TemporaryDirectory() as tmp:
    cloud = str(Path(tmp)/'cloud-clock')
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I'+str(root/'include'), str(root/'tests/cloud_clock_test.cpp'), '-o', cloud], check=True)
    subprocess.run([cloud], check=True)
    retry = str(Path(tmp)/'wifi-retry')
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I'+str(root/'include'), str(root/'tests/wifi_retry_test.cpp'), '-o', retry], check=True)
    subprocess.run([retry], check=True)
    names = str(Path(tmp)/'ble-names')
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I'+str(root/'include'), str(root/'tests/ble_name_test.cpp'), '-o', names], check=True)
    subprocess.run([names], check=True)
    broadcast = str(Path(tmp)/'broadcast')
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I'+str(root/'include'), '-I'+str(root/'tests/core_stubs'),
                    '-DHOST_TEST_OPENSSL', str(root/'tests/broadcast_test.cpp'), str(root/'src/radio_protocol.cpp'),
                    *flags, '-lcrypto', '-o', broadcast], check=True)
    subprocess.run([broadcast], check=True)
    common = ['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I'+str(root/'include')]
    pairing = str(Path(tmp)/'pairing')
    subprocess.run(common + ['-DHOST_TEST_OPENSSL', str(root/'tests/radio_pairing_test.cpp'),
                    str(root/'src/radio_pairing.cpp'), str(root/'src/radio_protocol.cpp'),
                    *flags, '-lcrypto', '-o', pairing], check=True)
    subprocess.run([pairing], check=True)
    core = str(Path(tmp)/'core')
    subprocess.run(common + ['-DHOST_TEST_OPENSSL', str(root/'tests/core_test.cpp'), str(root/'src/radio_protocol.cpp'), str(root/'src/radio_admin.cpp'), str(root/'src/output_codec.cpp')] + flags + ['-lcrypto', '-o', core], check=True)
    subprocess.run([core], check=True)
    admin = str(Path(tmp)/'admin')
    subprocess.run(common + ['-DHOST_TEST_OPENSSL', str(root/'tests/admin_test.cpp'), str(root/'src/radio_protocol.cpp'), str(root/'src/radio_admin.cpp')] + flags + ['-lcrypto', '-o', admin], check=True)
    subprocess.run([admin], check=True)
    health = str(Path(tmp)/'health')
    subprocess.run(common + ['-DHOST_TEST_OPENSSL', str(root/'tests/health_test.cpp'), str(root/'src/radio_protocol.cpp')] + flags + ['-lcrypto', '-o', health], check=True)
    subprocess.run([health], check=True)
    journal = str(Path(tmp)/'journal')
    subprocess.run(common + ['-I'+str(root/'tests/core_stubs'), str(root/'tests/reset_journal_test.cpp'), str(root/'src/reset_journal.cpp'), '-o', journal], check=True)
    subprocess.run([journal], check=True)
    sender = str(Path(tmp)/'sender')
    subprocess.run(common + [str(root/'tests/listener_sender.cpp'), str(root/'src/output_codec.cpp'), str(root/'src/socket_output.cpp'), '-o', sender], check=True)
    for mode, expected in [('osc', b'/next\0\0\0,i\0\0'+struct.pack('>i',100)), ('udp', b'next'), ('tcp', b'next\n')]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM if mode == 'tcp' else socket.SOCK_DGRAM) as listener:
            listener.settimeout(2)
            listener.bind(('127.0.0.1', 0))
            if mode == 'tcp': listener.listen(1)
            subprocess.run([sender, mode, str(listener.getsockname()[1])], check=True)
            if mode == 'tcp':
                connection, _ = listener.accept()
                with connection:
                    received = b''
                    while True:
                        part = connection.recv(1)  # TCP framing survives arbitrarily split reads.
                        if not part: break
                        received += part
            else: received = listener.recv(256)
            assert received == expected, (mode, received, expected)
            print(f'{mode}: actual local listener verified {received.hex()}')
    # ProPresenter receives one bounded HTTP request per cue, with no retry on failure.
    for mode, direction, response in [
        ('pro-next', 'next', b'HTTP/1.1 204 No Content\r\n\r\n'),
        ('pro-previous', 'previous', b'HTTP/1.1 204 No Content\r\n\r\n'),
        ('pro-reject', 'next', b'HTTP/1.1 404 Not Found\r\n\r\n'),
        ('pro-unknown', 'next', b''),
        ('pro-stall', 'next', None),
    ]:
        with socket.socket() as listener:
            listener.settimeout(2)
            listener.bind(('127.0.0.1', 0))
            listener.listen(1)
            port = listener.getsockname()[1]
            with subprocess.Popen([sender, mode, str(port)]) as process:
                connection, _ = listener.accept()
                with connection:
                    connection.settimeout(2)
                    request = b''
                    while not request.endswith(b'\r\n\r\n'):
                        chunk = connection.recv(160)
                        assert chunk
                        request += chunk
                    assert request == (f'GET /v1/trigger/{direction} HTTP/1.1\r\n'
                                       f'Host: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n').encode()
                    if response:
                        connection.sendall(response)
                    elif response is None:
                        # Keep the connection open without completing the status line.
                        connection.sendall(b'HTTP/1.1 ')
                        assert connection.recv(1) == b''
                assert process.wait(timeout=2) == 0
        print(f'{mode}: HTTP request and result verified')
    # Cancellation after TCP connect emits no bytes; a refused connection does not retry.
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0)); listener.listen(1); listener.settimeout(2)
        subprocess.run([sender, 'cancel', str(listener.getsockname()[1])], check=True)
        connection, _ = listener.accept()
        with connection:
            connection.settimeout(2)
            assert connection.recv(1) == b''
        port = listener.getsockname()[1]
    subprocess.run([sender, 'refused', str(port)], check=True, timeout=2)
    print('TCP cancellation emits no bytes; connection refusal returns without retry')
