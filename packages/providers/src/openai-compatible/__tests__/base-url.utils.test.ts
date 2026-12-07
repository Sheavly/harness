import { describe, expect, it } from 'vitest';
import { isWebAddress } from '../base-url.utils.js';

describe('isWebAddress', () => {
  it.each([
    'http://127.0.0.1:8080/v1',
    'http://10.0.0.5:9000/v1/',
    'https://models.example.com/v1',
    'http://localhost/v1',
    'http://[::1]:8080/v1',
    'http://host:8080',
    'HTTP://HOST/v1',
  ])('accepts %s', (address) => {
    expect(isWebAddress(address)).toBe(true);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://host/v1',
    'ws://host/v1',
    'javascript:alert(1)',
    'http://user:secret@host/v1',
    'https://user@host/v1',
    'http://:pw@host',
    'not a url',
    '',
  ])('refuses %s', (address) => {
    expect(isWebAddress(address)).toBe(false);
  });
});
