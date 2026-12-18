import React from "react";
import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";

/**
 * Shown for any path no route matches. The static host still answers these
 * with status 200, so the robots meta tells search engines not to index them
 * as real pages ("soft 404s"). React hoists it into <head>.
 */
const NotFoundPage: React.FC = () => (
  <div className="container mx-auto px-step-3 py-step-5 md:py-step-7 text-center">
    <meta
      name="robots"
      content="noindex"
    />
    <h2 className="text-heading-04 text-rmigray-800 mb-step-3">
      Page Not Found
    </h2>
    <p className="text-rmigray-600 mb-step-4">
      The page you're looking for doesn't exist or has moved.
    </p>
    <Link
      to="/"
      className="inline-flex items-center px-step-3 py-step-1 bg-energy text-white rounded-md hover:bg-energy-700 transition-colors duration-200"
    >
      <ArrowLeft
        size={16}
        className="mr-step-1"
      />
      Back to the home page
    </Link>
  </div>
);

export default NotFoundPage;
