# Terms of Use and Legal Disclaimer

**Effective Date:** December 2, 2026  
**Project:** Nuvio Web Enhanced (`https://nuvio-web-enhanced-rho.vercel.app/`)

By accessing, cloning, deploying, or using Nuvio Web Enhanced ("the Software"), you agree to the following terms and disclaimers.

## 1. Software Interface Only — No Media Hosting

Nuvio Web Enhanced is open-source client software designed to organize personal catalogs and play compatible media streams. **The Software and its maintainers do not provide, bundle, host, store, index, upload, cache permanently, distribute, or control any media files, video/audio streams, subtitles, scraper plugins, or third-party add-ons.**

The Software does not ship with pre-installed add-ons or copyrighted media streams. Any add-ons, scraper repositories, catalogs, metadata, cloud storage items, or media streams accessed through the interface originate solely from publicly available databases or external services, local files, and URLs explicitly configured or provided by the user—none of which belong to or are claimed by the developer.

## 2. User Responsibility & Lawful Use

You are solely responsible for:

- Ensuring that every add-on, URL, local file, cloud provider, or stream you configure or access complies with all applicable copyright, intellectual property, and local laws in your jurisdiction.
- Managing and securing any API keys, OAuth credentials, Supabase instances, or cloud storage tokens you configure.
- Evaluating the safety, legality, and trustworthiness of any third-party add-on or plugin before installing or executing it.

## 3. Third-Party Services & Copyright Claims

- Metadata (such as TMDB, Cinemeta, MDBList, IntroDB, AniSkip), optional account sync backends (Supabase), optional scrobbling (Trakt), cloud providers (TorBox), and user-added streaming add-ons are independent third-party services. The Software maintainers make no representations regarding their availability, accuracy, or legality.
- **Content Removal / DMCA Notices:** Because this repository and application interface do not host media content or operate third-party add-on servers, copyright owners or authorized agents seeking content removal must contact the upstream hosting provider or add-on operator actually serving the content.

## 4. Authorized Deployment & Acceptable Use

If you access a hosted instance (including `https://nuvio-web-enhanced-rho.vercel.app/`), you agree not to:

- Abuse, overload, or bypass host restrictions on server routes such as `/api/streamProxy`, `/api/streamProbe`, `/api/torbox`, or `/api/trakt/oauth`.
- Attempt SSRF, unauthorized network probing, credential harvesting, or circumvention of authentication/origin checks.
- Misrepresent a hosted deployment or fork as an official distribution of upstream projects (`NuvioMobile`, `movi-player`, `PlaysVideo`, or third-party providers).

Hosted demo deployments may modify, rate-limit, suspend, or discontinue service availability at any time without notice.

## 5. Disclaimer of Warranties & Limitation of Liability

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, OR UNINTERRUPTED OPERATION.

IN NO EVENT SHALL THE AUTHORS, MAINTAINERS, OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, CONTENT ACCESS DECISIONS, SERVICE INTERRUPTIONS, DATA LOSS, OR OTHER LIABILITY ARISING FROM THE USE OR MISUSE OF THE SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for source and dependency licensing terms.
