import { type AppType } from "next/app";

import { api } from "~/utils/api";
import { Analytics } from "@vercel/analytics/react";
import "prosemirror-view/style/prosemirror.css";
import "~/styles/globals.css";

const MyApp: AppType = ({ Component, pageProps }) => {
  return (
    <>
      <Component {...pageProps} />
      <Analytics />
    </>
  );
};

export default api.withTRPC(MyApp);
