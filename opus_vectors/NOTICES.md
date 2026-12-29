# Third-Party Notices

This package (`hirsel.ai/opus_vectors`) is licensed under the MIT license and
redistributes official RFC 8251 / Xiph Opus test vector prefixes.

## IETF RFC 8251 / Xiph Opus Test Vectors

- **Upstream:**
  - IETF RFC 8251 §11 (October 2017): https://www.rfc-editor.org/rfc/rfc8251.txt
  - Xiph Opus test vector archive `opus_testvectors-rfc8251.tar.gz` (SHA-256 `6b26a22f9ba87b2b836906a9bb7afec5f8e54d49553b1200382520ee6fedfa55`) and reference release https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6 (`ddbe48383984d56acd9e1ab6a090c54ca6b735a6`, v1.5.2)
- **Files:** `vectors.hirsel`
- **Changes:** Extracts verbatim byte prefixes of `testvector01`, `testvector07`, and `testvector12` encoded as Hirsel byte literals.
- **License:** IETF Simplified BSD License (TLP) / BSD-3-Clause (see also [`COPYING.opus`](COPYING.opus)).

```text
Copyright (c) 2017 IETF Trust and the persons identified as authors of the code.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.
- Neither the name of Internet Society, IETF or IETF Trust, nor the names
  of specific contributors, may be used to endorse or promote products
  derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```
