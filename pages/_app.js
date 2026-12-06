import '../styles/globals.css'
import Head from 'next/head'
import { installWriteInvalidation } from '../lib/clientCache'

// Any save to /api/* clears the cached page data (see lib/clientCache.js)
if (typeof window !== 'undefined') installWriteInvalidation()

export default function App({ Component, pageProps }) {
  return (
    <>
      <Head>
        <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📈</text></svg>" />
      </Head>
      <Component {...pageProps} />
    </>
  )
}
