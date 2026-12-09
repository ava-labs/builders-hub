import { redirect } from "next/navigation";

// The Fuji copies have no index page: the Fuji root opens the docs home.
export default function FujiDocsRoot() {
  redirect("/docs");
}
