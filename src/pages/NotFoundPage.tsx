import React from "react";
import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import PageMeta from "../components/PageMeta";

/**
 * Shown for any path no route matches. The static host still answers these
 * with status 200, so the robots meta tells search engines not to index them
 * as real pages ("soft 404s"). React hoists it into <head>.
 */
const NotFoundPage: React.FC = () => (
  <div className="container mx-auto px-4 py-8 text-center">
    <meta
      name="robots"
      content="noindex"
    />
    <PageMeta
      title="Page not found"
      canonical={false}
    />
    <h1 className="text-2xl font-bold text-rmigray-800 mb-4">Page Not Found</h1>
    <p className="text-rmigray-600 mb-6">
      The page you're looking for doesn't exist or has moved.
    </p>
    <Link
      to="/"
      className="inline-flex items-center px-4 py-2 bg-energy text-white rounded-md hover:bg-energy-700 transition-colors duration-200"
    >
      <ArrowLeft
        size={16}
        className="mr-2"
      />
      Back to the home page
    </Link>
  </div>
);

export default NotFoundPage;
